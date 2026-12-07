// ============================================================
// VIỆC WEBHOOK TIKTOK ĐI QUA CỔNG THEO CÔNG TẮC GIAN — lát 1 mục 5e (07/12/2026).
//
//   · Gian chưa bật công tắc: không có phạm vi cổng — đường cũ nguyên vẹn.
//   · Gian đã bật: lệnh kéo chi tiết đơn + hỏi yêu cầu hủy chạy TRONG phạm vi;
//     chốt phiếu đẩy tồn chạy NGOÀI phạm vi (việc đẩy tồn sang gian khác không
//     được thừa hưởng phạm vi của gian này).
//   · Cổng hoãn lúc hỏi yêu cầu hủy (type 11): vẫn chốt phiếu tồn rồi mới ném
//     cho hàng đợi xếp lại; lỗi thường ở bước đó vẫn chỉ ghi log như cũ.
//
// Không DB: tầng dịch vụ TikTok, kho, ngủ đông đều là bản giả.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Channel } from "@prisma/client";

import { finishStockPush } from "../inventory-push";
import { syncTiktokCancelRequests } from "../tiktok/cancel-requests";
import { currentTiktokGatewayScope, type TiktokGatewayScope } from "../tiktok/gateway-scope";
import { findTiktokChannelByShopId, processTiktokOrderEvent } from "../tiktok/service";
import { handleTiktokOrderJob } from "../tiktok/webhook-queue";
import { GatewayDeferError } from "../../services/marketplace-gateway";

vi.mock("../tiktok/service", () => ({
  findTiktokChannelByShopId: vi.fn(),
  processTiktokAuthorizationEvent: vi.fn(),
  processTiktokOrderEvent: vi.fn(),
}));
vi.mock("../tiktok/cancel-requests", () => ({ syncTiktokCancelRequests: vi.fn() }));
vi.mock("../inventory-push", () => ({ finishStockPush: vi.fn() }));
vi.mock("../shopee/inventory-sync", () => ({ createSyncAlert: vi.fn() }));
vi.mock("../../services/plan-hibernation", () => ({ HIBERNATED_SKIP_NOTE: "ngủ đông", isHibernated: () => false }));

const SHOP = "7494658873292655439";
const ORDER = "587630682309953069";
const channel = { id: "ch1", shopName: "Gian thử", externalShopId: SHOP, shopCipher: "cipherA" } as unknown as Channel;
const found = { found: true, created: false, orderStatus: "AWAITING_SHIPMENT", inventory: "none" as const };
const cancelResult = { scanned: 1, flagged: 1, unflagged: 0, ordersNotFound: 0 };
const defer = () => new GatewayDeferError(60_000, "rate_limit", `TIKTOK:k|shop:${SHOP}|ep:/return_refund/202309/cancellations/search`);

/** Phạm vi cổng nhìn thấy ở từng bước của việc. */
let seen: Record<"order" | "cancel" | "stock", TiktokGatewayScope | undefined>;

beforeEach(() => {
  vi.clearAllMocks();
  seen = { order: undefined, cancel: undefined, stock: undefined };
  vi.mocked(findTiktokChannelByShopId).mockResolvedValue(channel);
  vi.mocked(processTiktokOrderEvent).mockImplementation(async () => {
    seen.order = currentTiktokGatewayScope();
    return found;
  });
  vi.mocked(syncTiktokCancelRequests).mockImplementation(async () => {
    seen.cancel = currentTiktokGatewayScope();
    return cancelResult;
  });
  vi.mocked(finishStockPush).mockImplementation(async () => {
    seen.stock = currentTiktokGatewayScope();
    return { queued: 0 };
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS;
  vi.restoreAllMocks();
});

describe("handleTiktokOrderJob — công tắc đi qua cổng", () => {
  it("gian CHƯA bật: không bước nào có phạm vi cổng", async () => {
    process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS = "111,222";
    await expect(handleTiktokOrderJob(SHOP, ORDER, 11)).resolves.toBeNull();
    expect(seen).toEqual({ order: undefined, cancel: undefined, stock: undefined });
  });

  it("gian ĐÃ bật: kéo chi tiết đơn + hỏi yêu cầu hủy trong phạm vi của đúng gian; chốt phiếu tồn ngoài phạm vi", async () => {
    process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS = `111,${SHOP}`;
    await expect(handleTiktokOrderJob(SHOP, ORDER, 11)).resolves.toBeNull();
    expect(seen.order).toEqual({ shop: SHOP, shopCipher: "cipherA" });
    expect(seen.cancel).toEqual({ shop: SHOP, shopCipher: "cipherA" });
    expect(seen.stock).toBeUndefined();
  });

  it("cổng hoãn lúc kéo chi tiết đơn → ném nguyên cho hàng đợi xếp lại; chưa đụng kho", async () => {
    process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS = "all";
    const err = defer();
    vi.mocked(processTiktokOrderEvent).mockRejectedValue(err);
    await expect(handleTiktokOrderJob(SHOP, ORDER, 1)).rejects.toBe(err);
    expect(finishStockPush).not.toHaveBeenCalled();
  });

  it("cổng hoãn lúc hỏi yêu cầu hủy (type 11) → VẪN chốt phiếu tồn của đơn vừa ghi, rồi mới ném để xếp lại", async () => {
    process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS = "all";
    const err = defer();
    const ticket = { productIds: ["p1"] };
    vi.mocked(processTiktokOrderEvent).mockResolvedValue({ ...found, stockTicket: ticket } as never);
    vi.mocked(syncTiktokCancelRequests).mockRejectedValue(err);
    await expect(handleTiktokOrderJob(SHOP, ORDER, "11")).rejects.toBe(err);
    expect(finishStockPush).toHaveBeenCalledWith(ticket);
  });

  it("lỗi thường lúc hỏi yêu cầu hủy → chỉ ghi log như cũ, việc đơn vẫn xong", async () => {
    process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS = "all";
    vi.mocked(syncTiktokCancelRequests).mockRejectedValue(new Error("TikTok 5xx giả lập"));
    await expect(handleTiktokOrderJob(SHOP, ORDER, 11)).resolves.toBeNull();
    expect(finishStockPush).toHaveBeenCalledTimes(1);
  });

  it("sự kiện không phải type 11 → không hỏi yêu cầu hủy", async () => {
    process.env.TIKTOK_WEBHOOK_GATEWAY_SHOPS = "all";
    await handleTiktokOrderJob(SHOP, ORDER, 1);
    expect(syncTiktokCancelRequests).not.toHaveBeenCalled();
  });
});
