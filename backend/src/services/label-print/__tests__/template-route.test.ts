import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { buildFakeLabelPdf } from "../../fulfillment/fake-label-pdf";
import { mergePdfParts } from "../../fulfillment/merge-pdf";
import { DEFAULT_LABEL_TEMPLATE, parseLabelTemplate, type LabelTemplate } from "../../label-overlay/template";
import { ordersNeedingLocation, planAnnotations, routeOrders, type AnnotateOrder } from "../annotate";
import { legacyCanPlace, legacyToPrintTemplate, mergeLegacyIntoPrint, printToLegacyTemplate } from "../template/legacy";
import { resolveTemplate, type OwnerTemplateSet } from "../template/resolve";
import { DEFAULT_PRINT_TEMPLATE, parsePrintTemplate, type PrintTemplate } from "../template/schema";

// MẪU CỦA GIAN → ĐƯỜNG IN (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13). Điều phải giữ:
//   · production CHƯA có khuôn tem thật → không đơn nào đi bộ khối mới, khách TikTok của app cũ
//     vẫn được chèn bảng gọn y như trước;
//   · mẫu cũ ↔ mẫu mới đổi qua lại không tự bật thêm thứ khách chưa chọn.

const OLD_ON: LabelTemplate = parseLabelTemplate({
  enabled: true,
  showSku: true,
  showVariant: true,
  showName: false,
  note: "Cảm ơn bạn đã mua hàng",
  onePage: true,
  manualZoneMm: 38,
});
const NEW_ON: PrintTemplate = { ...DEFAULT_PRINT_TEMPLATE, enabled: true };

const emptySet = (over: Partial<OwnerTemplateSet> = {}): OwnerTemplateSet => ({
  defaultTemplate: null,
  overrides: new Map(),
  legacy: {},
  ...over,
});

let seq = 0;
const order = (platform: ChannelName, over: Partial<AnnotateOrder> = {}): AnnotateOrder => {
  seq += 1;
  return {
    id: `don-${seq}`,
    orderCode: `MA${seq}`,
    trackingCode: `VD${seq}`,
    buyerNote: null,
    sellerNote: null,
    shippingCarrierName: null,
    labelPrintedAt: null,
    channel: { channelName: platform, labelTemplateId: null },
    items: [
      { productName: "Áo thun cổ tròn", channelSku: "AO-DEN-M", quantity: 2, variantName: "Đen, M", externalId: "1", productId: "sp-1" },
    ],
    ...over,
  };
};

describe("mẫu cũ ↔ mẫu mới", () => {
  it("mẫu cũ → mẫu mới: giữ đúng cột bảng + dòng nhắn, KHÔNG tự bật khối mới", () => {
    const t = legacyToPrintTemplate(OLD_ON);
    expect(t.enabled).toBe(true);
    expect(t.pickTable).toEqual({ on: true, sku: true, variant: true, name: false, location: false });
    expect(t.shopMessage).toBe("Cảm ơn bạn đã mua hàng");
    expect([t.itemCount, t.express, t.reprint, t.buyerNote, t.sellerNote, t.printedAt]).toEqual(Array(6).fill(false));
  });

  it("mẫu mới → khuôn app cũ: hai ô riêng của mẫu cũ (một tờ, chiều cao vùng) lấy từ bản đang lưu", () => {
    const old = printToLegacyTemplate({ ...NEW_ON, shopMessage: "Xin cảm ơn" }, OLD_ON);
    expect(old).toMatchObject({ enabled: true, showSku: true, showVariant: true, showName: false, note: "Xin cảm ơn" });
    expect(old.onePage).toBe(true);
    expect(old.manualZoneMm).toBe(38);
    // Không có bản cũ → mặc định của bộ chèn cũ.
    expect(printToLegacyTemplate(NEW_ON).manualZoneMm).toBe(DEFAULT_LABEL_TEMPLATE.manualZoneMm);
  });

  it("bộ chèn cũ chỉ đặt được bảng khi shop đã có chiều cao vùng chèn (máy chủ không tự dò)", () => {
    // Shop mới chưa từng mở màn cũ: bật mẫu mới thì vận đơn vẫn in nguyên phiếu sàn → màn chỉnh
    // không được nói "in được bảng sản phẩm".
    expect(legacyCanPlace(undefined, false)).toBe(false);
    expect(legacyCanPlace(parseLabelTemplate({ enabled: true }), false)).toBe(false);
    expect(legacyCanPlace(OLD_ON, false)).toBe(true);
    // Đã đặt chiều cao rồi tắt mẫu: bật lại ở màn mới vẫn chèn được.
    expect(legacyCanPlace({ ...OLD_ON, enabled: false }, false)).toBe(true);
    expect(legacyCanPlace(undefined, true)).toBe(true);
  });

  it("mẫu mới tắt bảng nhặt hàng → bản cũ coi như tắt (bộ chèn cũ chỉ biết vẽ bảng)", () => {
    expect(printToLegacyTemplate({ ...NEW_ON, pickTable: { ...NEW_ON.pickTable, on: false } }, OLD_ON).enabled).toBe(false);
  });

  it("app cũ lưu đè lên mẫu mới: chỉ đổi ô app cũ biết, khối mới giữ nguyên", () => {
    const current = parsePrintTemplate({ ...NEW_ON, buyerNote: true, printedAt: true, pickTable: { ...NEW_ON.pickTable, location: true } });
    const next = mergeLegacyIntoPrint(current, parseLabelTemplate({ ...OLD_ON, showName: true, note: "Mới" }));
    expect(next.pickTable).toEqual({ on: true, sku: true, variant: true, name: true, location: true });
    expect(next.shopMessage).toBe("Mới");
    expect([next.buyerNote, next.printedAt, next.itemCount]).toEqual([true, true, true]);
    // App cũ tắt mẫu → tắt công tắc tổng, không đụng ô bảng.
    const off = mergeLegacyIntoPrint({ ...current, pickTable: { ...current.pickTable, on: false } }, { ...OLD_ON, enabled: false });
    expect(off.enabled).toBe(false);
    expect(off.pickTable.on).toBe(false);
  });
});

describe("gian này in theo mẫu nào", () => {
  const set = emptySet({
    defaultTemplate: NEW_ON,
    overrides: new Map([["rieng", { ...NEW_ON, shopMessage: "Gian riêng" }]]),
    legacy: { TIKTOK: OLD_ON },
  });

  it("mẫu riêng của gian → mẫu Mặc định → mẫu cũ theo sàn → không có gì", () => {
    expect(resolveTemplate(set, { labelTemplateId: "rieng", platform: "SHOPEE" })).toMatchObject({ engine: "blocks", source: "channel" });
    expect(resolveTemplate(set, { labelTemplateId: null, platform: "SHOPEE" })).toMatchObject({ engine: "blocks", source: "default" });
    expect(resolveTemplate(emptySet({ legacy: { TIKTOK: OLD_ON } }), { labelTemplateId: null, platform: "TIKTOK" })).toEqual({
      engine: "legacy",
      template: OLD_ON,
    });
    expect(resolveTemplate(emptySet({ legacy: { TIKTOK: OLD_ON } }), { labelTemplateId: null, platform: "SHOPEE" })).toEqual({ engine: "none" });
    expect(resolveTemplate(emptySet(), { labelTemplateId: null, platform: "TIKTOK" })).toEqual({ engine: "none" });
  });

  it("id mẫu riêng trỏ tới mẫu đã xóa → coi như gian không có mẫu riêng", () => {
    expect(resolveTemplate(set, { labelTemplateId: "da-xoa", platform: "SHOPEE" })).toMatchObject({ source: "default" });
  });

  it("chủ shop đã lưu mẫu Mặc định ở trạng thái TẮT → mẫu cũ đang bật KHÔNG sống lại", () => {
    const off = emptySet({ defaultTemplate: { ...NEW_ON, enabled: false }, legacy: { TIKTOK: OLD_ON } });
    const routes = routeOrders(off, [order("TIKTOK"), order("SHOPEE")], { allowSampleMolds: true });
    expect(routes).toEqual({ blocks: [], legacy: [], notReady: 0 });
  });
});

describe("chia đường cho một lượt in", () => {
  const orders = () => [order("TIKTOK"), order("TIKTOK"), order("SHOPEE"), order("LAZADA")];

  it("PRODUCTION + shop còn mẫu cũ (chưa lưu mẫu mới): TikTok chèn bảng gọn y như trước, sàn khác in nguyên", () => {
    const routes = routeOrders(emptySet({ legacy: { TIKTOK: OLD_ON } }), orders(), { allowSampleMolds: false });
    expect(routes.blocks).toEqual([]);
    expect(routes.notReady).toBe(0);
    expect(routes.legacy).toHaveLength(1);
    expect(routes.legacy[0].platform).toBe("TIKTOK");
    expect(routes.legacy[0].template).toEqual(OLD_ON);
    expect(routes.legacy[0].orders).toHaveLength(2);
  });

  it("PRODUCTION + shop đã lưu mẫu mới: TikTok và Shopee đã có khuôn thật → đi bộ khối mới (thôi bảng gọn kiểu cũ), Lazada đếm 'chưa sẵn sàng'", () => {
    const set = emptySet({ defaultTemplate: { ...NEW_ON, shopMessage: "Xin cảm ơn" }, legacy: { TIKTOK: OLD_ON } });
    const list = orders();
    const routes = routeOrders(set, list, { allowSampleMolds: false });
    const withMold = list.filter((o) => o.channel.channelName === "TIKTOK" || o.channel.channelName === "SHOPEE");
    expect(routes.blocks.map((b) => b.order.id).sort()).toEqual(withMold.map((o) => o.id).sort());
    expect(routes.notReady).toBe(list.length - withMold.length);
    expect(routes.legacy).toEqual([]);
  });

  it("có khuôn (máy dev với tem mẫu): mọi sàn đi bộ khối mới, gian có mẫu riêng dùng mẫu riêng", () => {
    const own = { ...NEW_ON, shopMessage: "Gian riêng" };
    const set = emptySet({ defaultTemplate: NEW_ON, overrides: new Map([["rieng", own]]), legacy: { TIKTOK: OLD_ON } });
    const list = [...orders(), order("SHOPEE", { channel: { channelName: "SHOPEE", labelTemplateId: "rieng" } })];
    const routes = routeOrders(set, list, { allowSampleMolds: true });
    expect(routes.legacy).toEqual([]);
    expect(routes.notReady).toBe(0);
    expect(routes.blocks).toHaveLength(5);
    expect(routes.blocks[4].template.shopMessage).toBe("Gian riêng");
    expect(routes.blocks[0].template.shopMessage).toBe("");
  });

  it("mẫu mới bật nhưng tắt bảng: TikTok đi bộ khối mới, KHÔNG rơi về bảng gọn kiểu cũ (không vẽ bảng khách đã tắt)", () => {
    const set = emptySet({ defaultTemplate: { ...NEW_ON, pickTable: { ...NEW_ON.pickTable, on: false } }, legacy: { TIKTOK: OLD_ON } });
    const routes = routeOrders(set, [order("TIKTOK")], { allowSampleMolds: false });
    expect(routes.legacy).toEqual([]);
    expect(routes.blocks).toHaveLength(1);
    expect(routes.blocks[0].template.pickTable.on).toBe(false);
    expect(routes.notReady).toBe(0);
  });

  it("chỉ đơn bật cột vị trí mới cần đọc vị trí kệ", () => {
    const withLoc = { ...NEW_ON, pickTable: { ...NEW_ON.pickTable, location: true } };
    const set = emptySet({ defaultTemplate: NEW_ON, overrides: new Map([["vt", withLoc]]) });
    const a = order("SHOPEE");
    const b = order("SHOPEE", { channel: { channelName: "SHOPEE", labelTemplateId: "vt" } });
    expect(ordersNeedingLocation(routeOrders(set, [a, b], { allowSampleMolds: true })).map((o) => o.id)).toEqual([b.id]);
  });
});

describe("ghép tệp có chú thích", () => {
  const fakeLabel = (platform: ChannelName, o: AnnotateOrder) =>
    buildFakeLabelPdf({
      platform,
      shopName: "Shop Mẫu",
      orderCode: o.orderCode,
      trackingCode: o.trackingCode ?? "MAU",
      carrierName: "Hãng mẫu",
      items: o.items.map((i) => ({ name: i.productName, variant: i.variantName ?? null, sku: i.channelSku ?? "", quantity: i.quantity })),
    });
  const pagesOf = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount();

  it("ba sàn, mỗi đơn một tờ: đủ số đơn đã chú thích, không tờ kèm, không tính 'chưa chèn được'", async () => {
    const list = [order("TIKTOK", { buyerNote: "Giao giờ hành chính giúp em" }), order("SHOPEE", { labelPrintedAt: new Date("2026-12-08T03:00:00Z") }), order("LAZADA")];
    const single = new Map<string, Buffer>();
    for (const o of list) single.set(o.id, Buffer.from(await fakeLabel(o.channel.channelName, o)));
    const routes = routeOrders(emptySet({ defaultTemplate: NEW_ON }), list, { allowSampleMolds: true });
    const plans = await planAnnotations({ routes, single, locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts(list.map((o) => ({ label: single.get(o.id)!, annotate: plans.annotate.get(o.id) ?? null })));
    expect(merged.overlay).toEqual({ applied: 3, missed: 0 });
    expect(plans.stats).toEqual({ applied: 3, missed: 0, extraSheets: 0, truncatedNotes: 0, notReady: 0 });
    expect(await pagesOf(merged.pdf)).toBe(3);
  });

  it("đơn 45 dòng: bảng không vừa → có tờ kèm, đếm đúng số tờ", async () => {
    const big = order("SHOPEE", {
      items: Array.from({ length: 45 }, (_, i) => ({
        productName: `Sản phẩm số ${i + 1}`,
        channelSku: `SKU-${i + 1}`,
        quantity: 1,
        variantName: "Mặc định",
        externalId: String(i),
        productId: null,
      })),
    });
    const single = new Map([[big.id, Buffer.from(await fakeLabel("SHOPEE", big))]]);
    const routes = routeOrders(emptySet({ defaultTemplate: NEW_ON }), [big], { allowSampleMolds: true });
    const plans = await planAnnotations({ routes, single, locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts([{ label: single.get(big.id)!, annotate: plans.annotate.get(big.id) }]);
    expect(plans.stats.applied).toBe(1);
    expect(plans.stats.extraSheets).toBeGreaterThan(0);
    expect(await pagesOf(merged.pdf)).toBe(1 + plans.stats.extraSheets);
  });

  it("tờ cỡ lạ (không khớp khuôn nào) → in NGUYÊN phiếu sàn, đếm 'chưa chèn được'", async () => {
    const o = order("SHOPEE");
    const odd = await PDFDocument.create();
    odd.addPage([500, 700]);
    const label = Buffer.from(await odd.save());
    const routes = routeOrders(emptySet({ defaultTemplate: NEW_ON }), [o], { allowSampleMolds: true });
    const plans = await planAnnotations({ routes, single: new Map([[o.id, label]]), locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts([{ label, annotate: plans.annotate.get(o.id) }]);
    expect(merged.overlay).toEqual({ applied: 0, missed: 1 });
    expect(plans.stats.missed).toBe(1);
    const page = (await PDFDocument.load(merged.pdf)).getPage(0).getSize();
    expect([Math.round(page.width), Math.round(page.height)]).toEqual([500, 700]);
  });

  it("móc vẽ ném lỗi giữa chừng → gỡ trang dở, chép nguyên phiếu sàn, lượt in không hỏng", async () => {
    const o = order("SHOPEE");
    const label = Buffer.from(await fakeLabel("SHOPEE", o));
    const merged = await mergePdfParts([
      {
        label,
        annotate: async (out) => {
          out.addPage([100, 100]);
          throw new Error("giả lập lỗi vẽ");
        },
      },
    ]);
    expect(merged.overlay).toEqual({ applied: 0, missed: 1 });
    expect(await pagesOf(merged.pdf)).toBe(await pagesOf(label));
  });
});
