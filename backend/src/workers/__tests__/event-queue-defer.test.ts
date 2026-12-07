// ============================================================
// HOÃN VIỆC evt.order KHI CỔNG GỌI SÀN CHƯA CHO GỌI — lát 1 mục 5e (07/12/2026).
//
// Hàng đợi evt.order chỉ cho thử lại 2 lần rồi chuyển sang hàng đợi lỗi và báo
// chủ shop. Việc bị cổng hoãn (sàn đang bóp gian đó) KHÔNG phải một lượt hỏng:
// phải được xếp lại hẹn giờ, không ghi lỗi vào dòng sự kiện, không ném cho
// pg-boss tính lượt thử. Lỗi thật thì vẫn đi đường cũ.
//
// Không DB: hàng đợi, hộp thư đến và hàm xử lý từng sàn đều là bản giả.
// ============================================================

import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleTiktokOrderJob } from "../../integrations/tiktok/webhook-queue";
import { enqueue } from "../../lib/queue";
import { GATEWAY } from "../../config/marketplace-read";
import { GatewayDeferError } from "../../services/marketplace-gateway";
import { markOrderEventsDone, markOrderEventsError, type OrderEventJob } from "../../services/webhook-inbox";
import { orderEventDeferSeconds, runOrderEventJob } from "../event-queue";

vi.mock("../../lib/queue", () => ({
  QUEUES: { evtOrder: "evt.order", evtAuth: "evt.auth", evtDead: "evt.dead" },
  enqueue: vi.fn(),
  hasLiveJob: vi.fn(),
  registerWorker: vi.fn(),
}));
vi.mock("../../services/webhook-inbox", () => ({
  orderEventKey: (j: OrderEventJob) => `${j.source}:${j.shopId}:${j.orderId}`,
  findStalePendingOrderEvents: vi.fn(),
  markEventById: vi.fn(),
  markOrderEventsDone: vi.fn(),
  markOrderEventsError: vi.fn(),
  markOrderEventsFailed: vi.fn(),
}));
vi.mock("../../integrations/tiktok/webhook-queue", () => ({
  alertTiktokJobFailed: vi.fn(),
  handleTiktokAuthJob: vi.fn(),
  handleTiktokOrderJob: vi.fn(),
}));
vi.mock("../../integrations/shopee/webhook-queue", () => ({
  alertShopeeJobFailed: vi.fn(),
  handleShopeeAuthJob: vi.fn(),
  handleShopeeOrderJob: vi.fn(),
}));
vi.mock("../../integrations/lazada/webhook", () => ({
  alertLazadaOrderJobFailed: vi.fn(),
  handleLazadaOrderJob: vi.fn(),
}));

const JOB: OrderEventJob = { source: "TIKTOK", shopId: "7494658873292655439", orderId: "587630682309953069", eventType: "1" };
const KEY = "TIKTOK:7494658873292655439:587630682309953069";
const defer = (waitMs: number) => new GatewayDeferError(waitMs, "rate_limit", "TIKTOK:k|shop:7494658873292655439");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(enqueue).mockResolvedValue({ queued: true, id: "new-job" });
  vi.mocked(markOrderEventsDone).mockResolvedValue(1);
  vi.mocked(markOrderEventsError).mockResolvedValue(1);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("orderEventDeferSeconds", () => {
  it("không sớm hơn mức cổng tự ngủ tại chỗ, không quá trần lùi theo gian, lệch thêm tối đa 20 %", () => {
    const floorS = GATEWAY.MAX_INLINE_WAIT_MS / 1000;
    const capS = GATEWAY.SHOP_BACKOFF.capMs / 1000;
    expect(orderEventDeferSeconds(0, 0)).toBe(floorS);
    expect(orderEventDeferSeconds(500, 0)).toBe(floorS);
    expect(orderEventDeferSeconds(45_000, 0)).toBe(45);
    expect(orderEventDeferSeconds(45_000, 1)).toBe(54);
    expect(orderEventDeferSeconds(45_001, 0)).toBe(46); // làm tròn LÊN — không quay lại trước mốc lùi
    expect(orderEventDeferSeconds(24 * 3600 * 1000, 0)).toBe(capS);
    expect(orderEventDeferSeconds(24 * 3600 * 1000, 1)).toBe(capS * 1.2);
  });
});

describe("runOrderEventJob — cổng hoãn", () => {
  it("handler ném GatewayDeferError → xếp lại đúng khóa gộp với giờ hẹn, KHÔNG ném, không đánh dấu dòng, không ghi lỗi", async () => {
    vi.mocked(handleTiktokOrderJob).mockRejectedValue(defer(45_000));
    await expect(runOrderEventJob(JOB, 0)).resolves.toBeUndefined();

    expect(enqueue).toHaveBeenCalledTimes(1);
    const [queue, data, opts] = vi.mocked(enqueue).mock.calls[0];
    expect(queue).toBe("evt.order");
    expect(data).toEqual({ ...JOB, deferrals: 1 });
    expect(opts?.key).toBe(KEY);
    expect(opts?.startAfterSeconds).toBeGreaterThanOrEqual(45);
    expect(opts?.startAfterSeconds).toBeLessThanOrEqual(54);
    expect(markOrderEventsDone).not.toHaveBeenCalled();
    expect(markOrderEventsError).not.toHaveBeenCalled();
  });

  it("hoãn ở lượt thử lại cuối cũng không thành lượt hỏng; đếm số lần hoãn tăng dần", async () => {
    vi.mocked(handleTiktokOrderJob).mockRejectedValue(defer(3_000));
    await expect(runOrderEventJob({ ...JOB, deferrals: 3 }, 2)).resolves.toBeUndefined();
    expect(vi.mocked(enqueue).mock.calls[0][1]).toMatchObject({ deferrals: 4 });
    expect(markOrderEventsError).not.toHaveBeenCalled();
  });

  it("đã có việc chờ của cùng đơn (queued = false) → vẫn kết thúc êm, việc đang chờ sẽ kéo đơn", async () => {
    vi.mocked(handleTiktokOrderJob).mockRejectedValue(defer(3_000));
    vi.mocked(enqueue).mockResolvedValue({ queued: false, id: null });
    await expect(runOrderEventJob(JOB, 0)).resolves.toBeUndefined();
    expect(markOrderEventsDone).not.toHaveBeenCalled();
  });

  it("không xếp lại được (hàng đợi hỏng) → ném, để pg-boss giữ việc và thử lại — không được mất việc", async () => {
    vi.mocked(handleTiktokOrderJob).mockRejectedValue(defer(3_000));
    vi.mocked(enqueue).mockRejectedValue(new Error("Hàng đợi chưa sẵn sàng"));
    await expect(runOrderEventJob(JOB, 0)).rejects.toThrow("Hàng đợi chưa sẵn sàng");
  });
});

describe("runOrderEventJob — đường cũ không đổi", () => {
  it("lỗi thật → ghi lỗi + số lượt vào dòng rồi ném cho pg-boss thử lại; không xếp việc mới", async () => {
    vi.mocked(handleTiktokOrderJob).mockRejectedValue(new Error("TikTok 5xx giả lập"));
    await expect(runOrderEventJob(JOB, 1)).rejects.toThrow("TikTok 5xx giả lập");
    expect(markOrderEventsError).toHaveBeenCalledWith(JOB, 2, "TikTok 5xx giả lập");
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("xong → đánh dấu mọi dòng chờ của đơn kèm ghi chú", async () => {
    vi.mocked(handleTiktokOrderJob).mockResolvedValue("sàn không trả chi tiết đơn");
    await runOrderEventJob(JOB, 0);
    expect(markOrderEventsDone).toHaveBeenCalledWith(JOB, 1, "sàn không trả chi tiết đơn");
    expect(enqueue).not.toHaveBeenCalled();
  });
});
