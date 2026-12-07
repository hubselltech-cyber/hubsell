// ============================================================
// LỆNH TIKTOK TRONG PHẠM VI "ĐI QUA CỔNG" — lát 1 mục 5e (07/12/2026,
// docs/CUNG-HOA-LOP-GOI-SAN.md mục 5f).
//
// Sự cố gốc (5 lần từ 26/10, nặng nhất 07/12): lượt quét hoàn / hủy dính 429 hạ
// làn nhịp RAM của gian xuống 0,2 lượt/giây, việc webhook của gian đó ngủ chờ
// làn ngay trong 4 slot pg-boss → đơn mọi gian về chậm tới 88 phút.
//
// Không DB, không gọi sàn: fetch giả, kho trạng thái cổng ở RAM, đồng hồ giả.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callApi } from "../tiktok/client";
import type { TikTokConfig } from "../tiktok/config";
import { currentTiktokGatewayScope, runInTiktokGatewayScope, tiktokWebhookViaGateway } from "../tiktok/gateway-scope";
import {
  acquireTiktokSlot,
  isTiktokRateLimited,
  noteTiktokThrottled,
  resetTiktokRateLimitLanes,
  tiktokRateLimitDeps,
} from "../tiktok/rate-limit";
import { DistinctShopStorm, GatewayDeferError, MemoryRateStore, type GatewayDeps } from "../../services/marketplace-gateway";

const cfg: TikTokConfig = { appKey: "k", appSecret: "s", serviceId: "1", redirectUri: "https://x/cb" };
const SHOP = "7494658873292655439";
const CIPHER = "cipherA";
const ORDER_DETAIL = "/order/202309/orders";
const CANCEL_SEARCH = "/return_refund/202309/cancellations/search";
const SHOP_KEY = `TIKTOK:k|shop:${SHOP}`;
const CANCEL_KEY = `${SHOP_KEY}|ep:${CANCEL_SEARCH}`;

let clock = 0;
let laneSleeps: number[] = [];
let gatewaySleeps: number[] = [];
let store: MemoryRateStore;
let gatewayDeps: GatewayDeps;
const realDeps = { ...tiktokRateLimitDeps };
const fetchSpy = vi.fn();

const ok = (data: unknown) => ({ status: 200, headers: new Headers(), json: async () => ({ code: 0, message: "Success", data }) });
const throttled = () => ({
  status: 200,
  headers: new Headers(),
  json: async () => ({ code: 36009002, message: "Too many requests.", request_id: "REQ-1", data: null }),
});

const inScope = <T>(fn: () => Promise<T>) => runInTiktokGatewayScope({ shop: SHOP, shopCipher: CIPHER, gatewayDeps }, fn);
const orderDetail = (shopCipher = CIPHER) =>
  callApi<{ v: number }>({ path: ORDER_DETAIL, accessToken: "t", shopCipher, query: { ids: "1" } }, cfg);
const cancelSearch = () =>
  callApi<{ v: number }>({ method: "POST", path: CANCEL_SEARCH, accessToken: "t", shopCipher: CIPHER, body: { order_ids: ["1"] } }, cfg);

beforeEach(() => {
  clock = 1_000_000;
  laneSleeps = [];
  gatewaySleeps = [];
  tiktokRateLimitDeps.now = () => clock;
  tiktokRateLimitDeps.sleep = async (ms: number) => {
    laneSleeps.push(ms);
    clock += ms;
  };
  tiktokRateLimitDeps.random = () => 0;
  resetTiktokRateLimitLanes();
  store = new MemoryRateStore(
    () => clock,
    () => 1
  );
  gatewayDeps = {
    store,
    now: () => clock,
    sleep: async (ms) => {
      gatewaySleeps.push(ms);
      clock += ms;
    },
    storm: new DistinctShopStorm(),
  };
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  Object.assign(tiktokRateLimitDeps, realDeps);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Công tắc theo gian TIKTOK_WEBHOOK_GATEWAY_SHOPS", () => {
  it("trống / off → không gian nào; all hoặc * → mọi gian; danh sách → đúng các gian có tên", () => {
    const env = (v?: string) => ({ TIKTOK_WEBHOOK_GATEWAY_SHOPS: v }) as NodeJS.ProcessEnv;
    expect(tiktokWebhookViaGateway(SHOP, env(undefined))).toBe(false);
    expect(tiktokWebhookViaGateway(SHOP, env("  "))).toBe(false);
    for (const off of ["off", "OFF", "0", "false"]) expect(tiktokWebhookViaGateway(SHOP, env(off))).toBe(false);
    for (const all of ["all", "ALL", "*", " all "]) expect(tiktokWebhookViaGateway(SHOP, env(all))).toBe(true);
    expect(tiktokWebhookViaGateway(SHOP, env(`111, ${SHOP} ,222`))).toBe(true);
    expect(tiktokWebhookViaGateway(SHOP, env("111,222"))).toBe(false);
    // Mã gian là tiền tố của một mã khác trong danh sách thì KHÔNG khớp.
    expect(tiktokWebhookViaGateway("7494", env(SHOP))).toBe(false);
  });
});

describe("callApi trong phạm vi đi qua cổng", () => {
  it("ngoài phạm vi không có gì; trong phạm vi còn nguyên sau các lần await", async () => {
    expect(currentTiktokGatewayScope()).toBeUndefined();
    await inScope(async () => {
      await Promise.resolve();
      expect(currentTiktokGatewayScope()).toMatchObject({ shop: SHOP, shopCipher: CIPHER });
    });
    expect(currentTiktokGatewayScope()).toBeUndefined();
  });

  it("làn RAM của gian đang ở đáy 0,2 lượt/giây: lệnh trong phạm vi gọi ngay, không ngủ; ngoài phạm vi phải chờ 5 giây", async () => {
    for (let i = 0; i < 10; i++) noteTiktokThrottled(CIPHER, "read");
    await acquireTiktokSlot(CIPHER, "read"); // lượt kế của làn chỉ được gửi sau 5 giây
    fetchSpy.mockResolvedValue(ok({ v: 1 }));

    await expect(inScope(() => orderDetail())).resolves.toEqual({ v: 1 });
    expect(laneSleeps).toEqual([]);
    expect(gatewaySleeps).toEqual([]);

    await orderDetail(); // cùng lệnh, ngoài phạm vi = đường cũ
    expect(laneSleeps).toEqual([5_000]);
  });

  it("sàn báo quá tải: gọi ĐÚNG MỘT lần rồi ném GatewayDeferError; làn RAM của gian không bị hạ", async () => {
    fetchSpy.mockResolvedValue(throttled());
    const err = await inScope(() => orderDetail()).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayDeferError);
    expect(err.reason).toBe("rate_limit");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(laneSleeps).toEqual([]);
    // Chi tiết đơn không có trần riêng theo endpoint → lùi khóa gian (docs TikTok: App × gian).
    expect(store.keys.get(SHOP_KEY)!.failures).toBe(1);

    // Làn RAM vẫn ở nhịp khởi điểm 3 lượt/giây: hai lượt kế cách nhau 333 ms.
    laneSleeps = [];
    void acquireTiktokSlot(CIPHER, "read");
    void acquireTiktokSlot(CIPHER, "read");
    expect(Math.round(laneSleeps[0])).toBe(333);
  });

  it("429 ở cancellations/search chỉ lùi khóa gian × endpoint: chi tiết đơn của gian vẫn đi ngay; hỏi lại yêu cầu hủy bị hoãn mà không tốn lệnh sàn", async () => {
    fetchSpy.mockResolvedValueOnce(throttled()).mockResolvedValue(ok({ v: 2 }));
    await expect(inScope(() => cancelSearch())).rejects.toMatchObject({ reason: "rate_limit", key: CANCEL_KEY });
    expect(store.keys.get(CANCEL_KEY)!.blockedUntilMs).toBe(clock + 60_000);
    expect(store.keys.get(SHOP_KEY)?.failures ?? 0).toBe(0);

    await expect(inScope(() => orderDetail())).resolves.toEqual({ v: 2 });
    expect(gatewaySleeps).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const again = await inScope(() => cancelSearch()).catch((e) => e);
    expect(again).toBeInstanceOf(GatewayDeferError);
    expect(again.reason).toBe("throttled");
    expect(again.waitMs).toBe(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2); // không gọi sàn khi khóa còn lùi
  });

  it("lệnh của GIAN KHÁC lọt vào phạm vi (việc nền thừa hưởng chuỗi async) → về đường cũ, không xin nhầm khóa", async () => {
    fetchSpy.mockResolvedValueOnce(throttled()).mockResolvedValue(ok({ v: 3 }));
    await expect(inScope(() => orderDetail("cipherB"))).resolves.toEqual({ v: 3 });
    expect(fetchSpy).toHaveBeenCalledTimes(2); // nghỉ-thử-lại tại chỗ như cũ
    expect(store.keys.size).toBe(0);
  });

  it("lệnh GHI trong phạm vi → đường cũ (không tự thử lại, không qua cổng)", async () => {
    fetchSpy.mockResolvedValue(throttled());
    const err = await inScope(() =>
      callApi<unknown>({ method: "POST", path: "/fulfillment/202309/packages/9/ship", accessToken: "t", shopCipher: CIPHER, body: {} }, cfg)
    ).catch((e) => e);
    expect(isTiktokRateLimited(err)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(store.keys.size).toBe(0);
  });

  it("lỗi nghiệp vụ khác trong phạm vi → ném nguyên vẹn, không lùi khóa nào", async () => {
    fetchSpy.mockResolvedValue({ status: 200, headers: new Headers(), json: async () => ({ code: 105005, message: "no access scope", data: null }) });
    const err = await inScope(() => orderDetail()).catch((e) => e);
    expect(err).not.toBeInstanceOf(GatewayDeferError);
    expect(String(err.message)).toBe("TikTok API lỗi (code 105005): no access scope");
    expect(store.keys.get(SHOP_KEY)?.failures ?? 0).toBe(0);
  });
});
