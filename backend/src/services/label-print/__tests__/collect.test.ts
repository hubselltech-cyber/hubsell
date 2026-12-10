import { describe, expect, it } from "vitest";
import { ChannelName, ShippingStatus, type Channel } from "@prisma/client";
import type { FulfillmentAdapter, LabelFetchResult } from "../../fulfillment";
import { collectLabels, type CollectDeps, type CollectOrder } from "../collect";

const channel = (id: string, channelName: ChannelName = ChannelName.SHOPEE) => ({ id, channelName }) as Channel;

function order(id: string, ch: Channel, shippingStatus: ShippingStatus = ShippingStatus.PROCESSED): CollectOrder {
  return {
    id,
    orderCode: `CODE-${id}`,
    channelId: ch.id,
    shippingStatus,
    trackingCode: null,
    platformPackageId: null,
    channel: ch,
  };
}

const pdf = (s: string) => Buffer.from(s);

/** Adapter giả: chỉ cần fetchLabels; ghi lại từng lượt gọi để kiểm nhóm theo gian. */
function stub(fetch: (ids: string[], combined: boolean) => LabelFetchResult | Promise<LabelFetchResult>) {
  const calls: { channelId: string; ids: string[]; combined: boolean; singleIds?: string[] }[] = [];
  const saved: { id: string; trackingCode?: string | null; packageId?: string | null }[] = [];
  const adapter = {
    fetchLabels: async (ch: Channel, refs: { id: string }[], opts?: { combined?: boolean; singleIds?: ReadonlySet<string> }) => {
      const ids = refs.map((r) => r.id);
      calls.push({ channelId: ch.id, ids, combined: Boolean(opts?.combined), singleIds: opts?.singleIds ? [...opts.singleIds] : undefined });
      return fetch(ids, Boolean(opts?.combined));
    },
  } as unknown as FulfillmentAdapter;
  const deps: CollectDeps = {
    adapterFor: (ch) => (ch.channelName === ChannelName.OFFLINE ? null : adapter),
    saveDiscovered: async (id, d) => {
      saved.push({ id, ...d });
    },
  };
  return { deps, calls, saved };
}

const eachOwnPdf = (ids: string[]): LabelFetchResult => ({
  pdfs: new Map(ids.map((id) => [id, pdf(`pdf-${id}`)])),
  discovered: new Map(),
  failed: [],
});

describe("collectLabels", () => {
  it("đơn chưa chuẩn bị hàng / không ở trạng thái in được: không gọi sàn, ghi đúng lý do", async () => {
    const ch = channel("c1");
    const { deps, calls } = stub(eachOwnPdf);
    const r = await collectLabels(
      [order("a", ch, ShippingStatus.PENDING), order("b", ch, ShippingStatus.DELIVERED)],
      { combined: false },
      deps
    );
    expect(calls).toEqual([]);
    expect(r.single.size).toBe(0);
    expect(r.failed).toEqual([
      { orderCode: "CODE-a", reason: "Chưa chuẩn bị hàng — sàn chưa cấp vận đơn" },
      { orderCode: "CODE-b", reason: "Đơn không ở trạng thái in được vận đơn" },
    ]);
  });

  it("gom theo gian: mỗi gian một lượt gọi, giữ thứ tự đơn trong gian", async () => {
    const c1 = channel("c1");
    const c2 = channel("c2", ChannelName.TIKTOK);
    const { deps, calls } = stub(eachOwnPdf);
    const r = await collectLabels(
      [order("a", c1), order("x", c2), order("b", c1, ShippingStatus.SHIPPING)],
      { combined: false },
      deps
    );
    expect(calls).toEqual([
      { channelId: "c1", ids: ["a", "b"], combined: false },
      { channelId: "c2", ids: ["x"], combined: false },
    ]);
    expect([...r.single.keys()].sort()).toEqual(["a", "b", "x"]);
    expect(r.failed).toEqual([]);
  });

  it("tệp gộp của sàn: đặt ở đơn đầu của phần gộp, đếm đủ đơn, bỏ phần gộp rỗng", async () => {
    const ch = channel("c1");
    const { deps, calls } = stub((ids) => ({
      pdfs: new Map([[ids[3], pdf("riêng")]]),
      combined: [
        { orderIds: [ids[0], ids[1], ids[2]], pdf: pdf("gộp") },
        { orderIds: [], pdf: pdf("rỗng") },
      ],
      discovered: new Map(),
      failed: [],
    }));
    const r = await collectLabels(["a", "b", "c", "d"].map((id) => order(id, ch)), { combined: true }, deps);
    expect(calls[0].combined).toBe(true);
    expect([...r.combinedByFirst.keys()]).toEqual(["a"]);
    expect([...r.inCombined].sort()).toEqual(["a", "b", "c"]);
    expect(r.combinedParts).toHaveLength(1);
    expect([...r.single.keys()]).toEqual(["d"]);
  });

  it("đơn sẽ được chèn chú thích: danh sách 'phải tải riêng' tới đúng adapter, kèm cờ xin tệp gộp", async () => {
    const ch = channel("c1");
    const { deps, calls } = stub(eachOwnPdf);
    await collectLabels(["a", "b", "c"].map((id) => order(id, ch)), { combined: true, singleIds: new Set(["b"]) }, deps);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ combined: true, singleIds: ["b"] });
  });

  it("mã vận đơn khám phá được: ghi lại và gán thẳng lên đơn; mã kiện chỉ ghi, không gán", async () => {
    const ch = channel("c1");
    const { deps, saved } = stub((ids) => ({
      pdfs: new Map(ids.map((id) => [id, pdf(id)])),
      discovered: new Map([
        ["a", { trackingCode: "SPX1" }],
        ["b", { packageId: "PKG9" }],
      ]),
      failed: [],
    }));
    const orders = [order("a", ch), order("b", ch)];
    await collectLabels(orders, { combined: false }, deps);
    expect(saved).toEqual([
      { id: "a", trackingCode: "SPX1" },
      { id: "b", packageId: "PKG9" },
    ]);
    expect(orders[0].trackingCode).toBe("SPX1");
    expect(orders[1].trackingCode).toBeNull();
    expect(orders[1].platformPackageId).toBeNull();
  });

  it("một gian lỗi: mọi đơn của gian đó báo lỗi, gian khác vẫn có vận đơn", async () => {
    const c1 = channel("c1");
    const c2 = channel("c2");
    const { deps } = stub((ids) => {
      if (ids.includes("a")) throw new Error("Sàn đang bảo trì");
      return eachOwnPdf(ids);
    });
    const r = await collectLabels([order("a", c1), order("b", c1), order("x", c2)], { combined: false }, deps);
    expect(r.failed).toEqual([
      { orderCode: "CODE-a", reason: "Sàn đang bảo trì" },
      { orderCode: "CODE-b", reason: "Sàn đang bảo trì" },
    ]);
    expect([...r.single.keys()]).toEqual(["x"]);
  });

  it("đơn sàn từ chối trong lượt: lý do của adapter được chuyển nguyên", async () => {
    const ch = channel("c1");
    const { deps } = stub((ids) => ({
      pdfs: new Map([[ids[0], pdf("ok")]]),
      discovered: new Map(),
      failed: [{ orderId: ids[1], orderCode: `CODE-${ids[1]}`, reason: "Sàn chưa cấp vận đơn" }],
    }));
    const r = await collectLabels([order("a", ch), order("b", ch)], { combined: false }, deps);
    expect(r.failed).toEqual([{ orderCode: "CODE-b", reason: "Sàn chưa cấp vận đơn" }]);
  });

  it("gian cửa hàng (không có adapter): không lỗi, không vận đơn", async () => {
    const ch = channel("c1", ChannelName.OFFLINE);
    const { deps, calls } = stub(eachOwnPdf);
    const r = await collectLabels([order("a", ch)], { combined: false }, deps);
    expect(calls).toEqual([]);
    expect(r.single.size).toBe(0);
    expect(r.failed).toEqual([]);
  });
});
