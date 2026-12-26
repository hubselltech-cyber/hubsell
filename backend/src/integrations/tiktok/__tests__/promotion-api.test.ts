// Lệnh Promotion của TikTok cho Flash Sale shop tự tạo (integrations/tiktok/promotion-api.ts).
// Không DB, không gọi sàn: lệnh gửi đi được thay bằng bản giả ghi lại từng yêu cầu.
import { describe, expect, it } from "vitest";
import {
  addActivityProducts,
  chunkBySkuCount,
  createFlashSaleActivity,
  deactivateActivity,
  flashSaleTitle,
  isPromotionBusinessError,
  promotionErrorText,
  removeActivityProducts,
  tiktokErrorCode,
  type ActivityProductInput,
  type PromotionAuth,
  type PromotionRequest,
  type PromotionSend,
} from "../promotion-api";

const AUTH: PromotionAuth = { accessToken: "t", shopCipher: "c", shopId: "7494000000000000001" };
const tiktokError = (code: number, message = "x") => new Error(`TikTok API lỗi (code ${code}): ${message}`);
const product = (productId: string, skus = 1, quantity: number | null = null): ActivityProductInput => ({
  productId,
  perUserLimit: 0,
  skus: Array.from({ length: skus }, (_, i) => ({ skuId: `${productId}${i}`, price: 67_500, quantity })),
});

/** Sàn giả: ghi lại yêu cầu; `answer` quyết định trả gì / ném gì cho từng yêu cầu. */
function fakeSend(answer: (req: PromotionRequest, n: number) => unknown = () => ({})) {
  const sent: PromotionRequest[] = [];
  const send: PromotionSend = async <T>(_auth: PromotionAuth, req: PromotionRequest) => {
    sent.push(req);
    const out = answer(req, sent.length);
    if (out instanceof Error) throw out;
    return out as T;
  };
  return { send, sent };
}

describe("phân loại lỗi của sàn", () => {
  it("đọc mã lỗi trong câu lỗi của lớp gọi TikTok", () => {
    expect(tiktokErrorCode(tiktokError(17029022))).toBe(17029022);
    expect(tiktokErrorCode(new Error("fetch failed"))).toBeNull();
  });

  it("mã nhóm khuyến mãi và thiếu quyền là lỗi nội dung; lỗi nội bộ / quá hạn / mạng / mã lạ là lỗi tạm", () => {
    expect(isPromotionBusinessError(tiktokError(17029022))).toBe(true);
    expect(isPromotionBusinessError(tiktokError(105005))).toBe(true);
    expect(isPromotionBusinessError(tiktokError(36009003))).toBe(false);
    expect(isPromotionBusinessError(tiktokError(17029055))).toBe(false);
    expect(isPromotionBusinessError(tiktokError(105002))).toBe(false);
    expect(isPromotionBusinessError(new Error("fetch failed"))).toBe(false);
  });

  it("lý do viết cho khách đọc; mã chưa có câu riêng thì giữ câu của sàn kèm mã", () => {
    expect(promotionErrorText(tiktokError(17029022))).toBe("Sản phẩm đang nằm trong một đợt khuyến mãi khác sắp hoặc đang chạy trên TikTok");
    expect(promotionErrorText(tiktokError(105005))).toContain("Kết nối lại gian");
    expect(promotionErrorText(tiktokError(17029999, "Something new"))).toBe("TikTok từ chối: Something new (mã 17029999)");
  });
});

describe("tạo đợt", () => {
  const START = new Date("2026-12-27T02:00:00Z"); // 09:00 ngày 27/12 giờ Việt Nam
  const END = new Date("2026-12-27T04:00:00Z");

  it("tên đợt: tên chiến dịch + ngày chạy theo giờ Việt Nam, gọn trong 50 ký tự, gạch dài đổi thành gạch thường", () => {
    expect(flashSaleTitle("Flash Sale 09:00–11:00", START)).toBe("Flash Sale 09:00-11:00 27/12");
    // 00:30 ngày 28/12 giờ Việt Nam = 17:30 ngày 27/12 giờ quốc tế.
    expect(flashSaleTitle("Đêm muộn", new Date("2026-12-27T17:30:00Z"))).toBe("Đêm muộn 28/12");
    const long = flashSaleTitle("Chiến dịch xả kho cuối năm cho toàn bộ áo thun nam nữ đủ màu đủ cỡ", START);
    expect([...long].length).toBeLessThanOrEqual(50);
    expect(long.endsWith(" 27/12")).toBe(true);
    expect(flashSaleTitle("   ", START)).toBe("Flash Sale 27/12");
  });

  it("gửi đúng loại đợt, cấp phân loại, giờ bắt đầu / kết thúc theo giây", async () => {
    const { send, sent } = fakeSend(() => ({ activity_id: "7136104329798256386", status: "DRAFT" }));
    expect(await createFlashSaleActivity(AUTH, { name: "Flash Sale 09:00–11:00", startAt: START, endAt: END }, START, send)).toBe("7136104329798256386");
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/promotion/202309/activities",
        endpoint: "/promotion/202309/activities",
        body: { title: "Flash Sale 09:00-11:00 27/12", activity_type: "FLASHSALE", product_level: "VARIATION", begin_time: 1798336800, end_time: 1798344000 },
      },
    ]);
  });

  it("tên trùng một đợt cũ của gian: thử lại MỘT lần với giờ phút giây gắn sau tên", async () => {
    const { send, sent } = fakeSend((_req, n) => (n === 1 ? tiktokError(17029004, "Duplicate activity title.") : { activity_id: "9" }));
    const now = new Date("2026-12-27T01:50:07Z"); // 08:50:07 giờ Việt Nam
    expect(await createFlashSaleActivity(AUTH, { name: "Flash Sale 09:00–11:00", startAt: START, endAt: END }, now, send)).toBe("9");
    expect(sent.map((r) => (r.body as { title: string }).title)).toEqual(["Flash Sale 09:00-11:00 27/12", "Flash Sale 09:00-11:00 27/12 085007"]);
  });

  it("lỗi khác thì ném ra, không thử lại; sàn không trả mã đợt cũng là lỗi", async () => {
    const bad = fakeSend(() => tiktokError(17029005, "Begin Time Earlier Than Now"));
    await expect(createFlashSaleActivity(AUTH, { name: "A", startAt: START, endAt: END }, START, bad.send)).rejects.toThrow("17029005");
    expect(bad.sent).toHaveLength(1);
    await expect(createFlashSaleActivity(AUTH, { name: "A", startAt: START, endAt: END }, START, fakeSend(() => ({})).send)).rejects.toThrow("không trả activity_id");
  });
});

describe("thêm sản phẩm vào đợt", () => {
  it("giá và số lượng đặt ở từng SKU; cấp sản phẩm luôn -1; bỏ trống số lượng / giới hạn mua thì gửi -1", async () => {
    const { send, sent } = fakeSend();
    const failed = await addActivityProducts(
      AUTH,
      "77",
      [
        { productId: "1001", perUserLimit: 2, skus: [{ skuId: "5001", price: 67_500, quantity: 10 }, { skuId: "5002", price: 59_000.9, quantity: null }] },
        { productId: "1002", perUserLimit: 0, skus: [{ skuId: "5003", price: 120_000, quantity: null }] },
      ],
      send
    );
    expect(failed).toEqual([]);
    expect(sent).toEqual([
      {
        method: "PUT",
        path: "/promotion/202309/activities/77/products",
        endpoint: "/promotion/202309/activities/{id}/products",
        body: {
          activity_id: "77",
          products: [
            {
              id: "1001",
              quantity_limit: -1,
              quantity_per_user: -1,
              skus: [
                { id: "5001", activity_price_amount: "67500", quantity_limit: 10, quantity_per_user: 2 },
                { id: "5002", activity_price_amount: "59000", quantity_limit: -1, quantity_per_user: 2 },
              ],
            },
            { id: "1002", quantity_limit: -1, quantity_per_user: -1, skus: [{ id: "5003", activity_price_amount: "120000", quantity_limit: -1, quantity_per_user: -1 }] },
          ],
        },
      },
    ]);
  });

  it("giới hạn mua mỗi khách kẹp ở 99 (trần của sàn)", async () => {
    const { send, sent } = fakeSend();
    await addActivityProducts(AUTH, "77", [{ ...product("1001"), perUserLimit: 500 }], send);
    expect((sent[0].body as { products: { skus: { quantity_per_user: number }[] }[] }).products[0].skus[0].quantity_per_user).toBe(99);
  });

  it("chia lô không quá 300 SKU một lệnh, không cắt đôi một sản phẩm", async () => {
    expect(chunkBySkuCount([product("1", 200), product("2", 150), product("3", 100), product("4", 60)]).map((b) => b.map((p) => p.productId))).toEqual([["1"], ["2", "3"], ["4"]]);
    const { send, sent } = fakeSend();
    await addActivityProducts(AUTH, "77", [product("1", 200), product("2", 150)], send);
    expect(sent).toHaveLength(2);
  });

  it("một sản phẩm sai làm hỏng cả lô → gửi lại từng sản phẩm, trả đúng sản phẩm bị từ chối kèm lý do, phần còn lại vẫn vào đợt", async () => {
    const { send, sent } = fakeSend((req) => {
      const ids = (req.body as { products: { id: string }[] }).products.map((p) => p.id);
      return ids.includes("1002") ? tiktokError(17029022, "The product or SKU cannot be in two ONGOING or NOT_START activities at the same time.") : {};
    });
    const failed = await addActivityProducts(AUTH, "77", [product("1001"), product("1002"), product("1003")], send);
    expect(failed).toEqual([{ productId: "1002", reason: "Sản phẩm đang nằm trong một đợt khuyến mãi khác sắp hoặc đang chạy trên TikTok" }]);
    expect(sent.map((r) => (r.body as { products: { id: string }[] }).products.map((p) => p.id))).toEqual([["1001", "1002", "1003"], ["1001"], ["1002"], ["1003"]]);
  });

  it("lô chỉ có một sản phẩm mà sai: không gửi lại, ghi luôn lý do", async () => {
    const { send, sent } = fakeSend(() => tiktokError(17029020, "Product discount exceeds limit."));
    expect(await addActivityProducts(AUTH, "77", [product("1001")], send)).toEqual([{ productId: "1001", reason: "Mức giảm vượt mức TikTok cho phép với sản phẩm này" }]);
    expect(sent).toHaveLength(1);
  });

  it("lỗi tạm (sàn lỗi nội bộ, mạng) thì ném ra để nơi gọi thử lại cả đợt — không coi là sản phẩm bị từ chối", async () => {
    await expect(addActivityProducts(AUTH, "77", [product("1001"), product("1002")], fakeSend(() => tiktokError(36009003, "Internal error")).send)).rejects.toThrow("36009003");
    const flaky = fakeSend((_req, n) => (n === 1 ? tiktokError(17029022) : new Error("fetch failed")));
    await expect(addActivityProducts(AUTH, "77", [product("1001"), product("1002")], flaky.send)).rejects.toThrow("fetch failed");
  });

  it("sản phẩm không có SKU nào thì không gửi", async () => {
    const { send, sent } = fakeSend();
    expect(await addActivityProducts(AUTH, "77", [{ productId: "1001", perUserLimit: 0, skus: [] }], send)).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("dừng đợt, gỡ sản phẩm", () => {
  it("dừng đợt: gửi lệnh Deactivate; đợt không còn / đã dừng / đã hết thì coi như xong", async () => {
    const ok = fakeSend();
    await deactivateActivity(AUTH, "77", ok.send);
    expect(ok.sent).toEqual([{ method: "POST", path: "/promotion/202309/activities/77/deactivate", endpoint: "/promotion/202309/activities/{id}/deactivate" }]);
    for (const code of [17029009, 17029010, 17029012]) await expect(deactivateActivity(AUTH, "77", fakeSend(() => tiktokError(code)).send)).resolves.toBeUndefined();
    await expect(deactivateActivity(AUTH, "77", fakeSend(() => tiktokError(36009003)).send)).rejects.toThrow("36009003");
  });

  it("gỡ sản phẩm: gửi id sản phẩm; sản phẩm không còn trong đợt thì coi như xong; danh sách rỗng thì không gọi", async () => {
    const ok = fakeSend();
    await removeActivityProducts(AUTH, "77", ["1001", "1002"], ok.send);
    expect(ok.sent).toEqual([{ method: "DELETE", path: "/promotion/202309/activities/77/products", endpoint: "/promotion/202309/activities/{id}/products", body: { product_ids: ["1001", "1002"] } }]);
    await expect(removeActivityProducts(AUTH, "77", ["1001"], fakeSend(() => tiktokError(17029023)).send)).resolves.toBeUndefined();
    const none = fakeSend();
    await removeActivityProducts(AUTH, "77", [], none.send);
    expect(none.sent).toEqual([]);
  });
});
