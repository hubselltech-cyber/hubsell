import { describe, expect, it } from "vitest";
import { ChannelName, ShippingStatus, type Channel, type Prisma } from "@prisma/client";
import type { FulfillmentAdapter } from "../../fulfillment";
import { routeOrders } from "../annotate";
import { refreshNotesForPrint, type RefreshDeps, type RefreshOrder } from "../refresh-notes";
import type { OwnerTemplateSet } from "../template/resolve";
import { DEFAULT_PRINT_TEMPLATE, type PrintTemplate } from "../template/schema";

// Người bán gõ ghi chú SAU khi đơn về thì đồng bộ nền không thấy (docs mục 10.40) → hỏi lại sàn trước khi in.
const REAL = { allowSampleMolds: false };
const set = (t: PrintTemplate | null = null): OwnerTemplateSet => ({ defaultTemplate: t, overrides: new Map(), legacy: {} });
const shop = (id: string, channelName: ChannelName = ChannelName.SHOPEE) =>
  ({ id, channelName, shopName: id, labelTemplateId: null }) as unknown as Channel;
let n = 0;
const order = (ch: Channel, over: Partial<RefreshOrder> = {}): RefreshOrder => {
  n += 1;
  return {
    id: `o${n}`,
    orderCode: `C${n}`,
    trackingCode: "T",
    buyerNote: null,
    sellerNote: null,
    shippingCarrierName: "SPX Express",
    shippingStatus: ShippingStatus.PROCESSED,
    channelId: ch.id,
    channel: ch,
    items: [],
    ...over,
  };
};

type Notes = Record<string, { buyer?: string; seller?: string }>;
function deps(notes: Notes, over: { fetch?: () => Promise<never>; timeoutMs?: number } = {}) {
  const calls: { channel: string; codes: string[] }[] = [];
  const saved: { id: string; data: Prisma.OrderUpdateInput }[] = [];
  const adapter = {
    fetchOrderNotes: async (ch: Channel, codes: string[]) => {
      calls.push({ channel: ch.id, codes });
      if (over.fetch) return over.fetch();
      return new Map(codes.filter((c) => notes[c]).map((c) => [c, notes[c]]));
    },
  } as unknown as FulfillmentAdapter;
  const d: RefreshDeps = { adapterFor: () => adapter, save: async (id, data) => void saved.push({ id, data }), timeoutMs: over.timeoutMs };
  return { d, calls, saved };
}

describe("lấy lại ghi chú trước khi in", () => {
  it("ghi chú người bán gõ sau khi đơn về: lưu lại VÀ lượt in này in luôn", async () => {
    const o = order(shop("s1"));
    expect(routeOrders(set(), [o], REAL).blocks).toHaveLength(0);
    const { d, saved } = deps({ [o.orderCode]: { seller: "  Tặng kèm móc khóa ", buyer: "" } });
    expect(await refreshNotesForPrint(set(), [o], d, REAL)).toEqual({ asked: 1, changed: 1 });
    expect(saved).toEqual([{ id: o.id, data: { sellerNote: "Tặng kèm móc khóa" } }]);
    expect(routeOrders(set(), [o], REAL).blocks.map((b) => b.notesOnly)).toEqual([true]);
  });

  it("người bán xóa / sửa ghi chú trên sàn thì theo sàn; lời khách nhắn không bị xóa bằng rỗng; không đổi thì không ghi", async () => {
    const ch = shop("s1");
    const gone = order(ch, { sellerNote: "cũ", buyerNote: "Gọi trước" });
    const same = order(ch, { sellerNote: "y nguyên" });
    const { d, saved } = deps({ [gone.orderCode]: { seller: "", buyer: "" }, [same.orderCode]: { seller: "y nguyên" } });
    expect((await refreshNotesForPrint(set(), [gone, same], d, REAL)).changed).toBe(1);
    expect(saved).toEqual([{ id: gone.id, data: { sellerNote: null } }]);
    expect([gone.sellerNote, gone.buyerNote]).toEqual([null, "Gọi trước"]);
  });

  it("120 đơn một gian = 3 lệnh, hai gian tách lệnh riêng", async () => {
    const a = shop("a");
    const { d, calls } = deps({});
    await refreshNotesForPrint(set(), [...Array.from({ length: 120 }, () => order(a)), order(shop("b"))], d, REAL);
    expect(calls.filter((c) => c.channel === "a").map((c) => c.codes.length)).toEqual([50, 50, 20]);
    expect(calls.filter((c) => c.channel === "b")).toHaveLength(1);
  });

  it("KHÔNG gọi sàn khi có lấy về cũng không in được: tắt công tắc, hãng chưa có chỗ, đơn chưa in được, TikTok chưa bật", async () => {
    const { d, calls } = deps({});
    const ch = shop("s1");
    await refreshNotesForPrint(set({ ...DEFAULT_PRINT_TEMPLATE, orderNotes: false }), [order(ch)], d, REAL);
    await refreshNotesForPrint(
      set(),
      [
        order(ch, { shippingCarrierName: "Giao Hàng Nhanh" }),
        order(ch, { shippingCarrierName: "Green SM" }),
        order(ch, { shippingStatus: ShippingStatus.PENDING }),
        order(shop("t", ChannelName.TIKTOK), { shippingCarrierName: "Standard shipping · J&T Express" }),
      ],
      d,
      REAL
    );
    expect(calls).toEqual([]);
    // SPX Instant (hỏa tốc) có chân tem từ 20/12 → có hỏi. Shop chọn mẫu có bảng sản phẩm thì hãng chỉ có khuôn ô hàng
    // hóa (Giao Hàng Nhanh) cũng có chỗ in ghi chú → có hỏi.
    await refreshNotesForPrint(set(), [order(ch, { shippingCarrierName: "SPX Instant" })], d, REAL);
    expect(calls).toHaveLength(1);
    await refreshNotesForPrint(set({ ...DEFAULT_PRINT_TEMPLATE, enabled: true, layout: "trim1" }), [order(ch, { shippingCarrierName: "Giao Hàng Nhanh" })], d, REAL);
    expect(calls).toHaveLength(2);
    calls.length = 0;
    // TikTok bật "In thêm thông tin đóng hàng" thì có chỗ in ghi chú → có hỏi.
    const on = set({ ...DEFAULT_PRINT_TEMPLATE, enabled: true });
    await refreshNotesForPrint(on, [order(shop("t", ChannelName.TIKTOK), { shippingCarrierName: "Standard shipping · J&T Express" })], d, REAL);
    expect(calls).toHaveLength(1);
  });

  it("sàn lỗi hoặc treo: không ném, giữ ghi chú đang lưu, lượt in đi tiếp", async () => {
    const o = order(shop("s1"), { sellerNote: "cũ" });
    const broken = deps({}, { fetch: () => Promise.reject(new Error("429")) });
    expect(await refreshNotesForPrint(set(), [o], broken.d, REAL)).toEqual({ asked: 0, changed: 0 });
    let release: (v: never) => void = () => {};
    const hung = deps({}, { timeoutMs: 20, fetch: () => new Promise<never>((r) => (release = r)) });
    await refreshNotesForPrint(set(), [o], hung.d, REAL);
    expect(o.sellerNote).toBe("cũ");
    // Sàn trả lời SAU khi đã hết giờ chờ: không đổi đơn dưới chân lượt in.
    release(new Map([[o.orderCode, { seller: "mới" }]]) as never);
    await new Promise((r) => setTimeout(r, 5));
    expect(o.sellerNote).toBe("cũ");
    expect(hung.saved).toEqual([]);
  });

  it("đơn Điểm nhận hàng (khuôn 17/12) in được ghi chú ở chân tem, kể cả khi shop chọn mẫu Thêm ô ghi chú", () => {
    const o = order(shop("s1"), { shippingCarrierName: "Điểm nhận hàng", buyerNote: "Gọi trước khi giao" });
    expect(routeOrders(set(), [o], REAL).blocks.map((b) => b.notesOnly)).toEqual([true]);
    expect(routeOrders(set({ ...DEFAULT_PRINT_TEMPLATE, enabled: true, layout: "trim1" }), [o], REAL).blocks).toHaveLength(1);
  });
});
