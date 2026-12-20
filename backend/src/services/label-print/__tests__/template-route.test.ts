import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { buildFakeLabelPdf } from "../../fulfillment/fake-label-pdf";
import { mergePdfParts } from "../../fulfillment/merge-pdf";
import { DEFAULT_LABEL_TEMPLATE, parseLabelTemplate, type LabelTemplate } from "../../label-overlay/template";
import { ordersNeedingLocation, planAnnotations, routeOrders, type AnnotateOrder } from "../annotate";
import { legacyCanPlace, legacyToPrintTemplate, mergeLegacyIntoPrint, printToLegacyTemplate } from "../template/legacy";
import { resolveTemplate, type OwnerTemplateSet } from "../template/resolve";
import { DEFAULT_PRINT_TEMPLATE, notesOnlyTemplate, parsePrintTemplate, parsePrintTemplateForSave, type PrintTemplate } from "../template/schema";
import { buildBlocks } from "../blocks";
import { notesOnlyFits, notesOnlyScope, annotatableCarriers, printableCarriers, tailOnlyFor } from "../molds/resolve";
import { sampleFacts } from "../preview";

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
    channel: { channelName: platform, labelTemplateId: null },
    items: [
      { productName: "Áo thun cổ tròn", channelSku: "AO-DEN-M", quantity: 2, variantName: "Đen, M", externalId: "1", productId: "sp-1" },
    ],
    ...over,
  };
};

describe("mẫu cũ ↔ mẫu mới", () => {
  it("mẫu cũ → mẫu mới: giữ đúng cột bảng + dòng nhắn, KHÔNG tự bật khối mới — trừ ghi chú của đơn (bật sẵn 10/12)", () => {
    const t = legacyToPrintTemplate(OLD_ON);
    expect(t.enabled).toBe(true);
    expect(t.pickTable).toEqual({ on: true, sku: true, itemSku: false, variant: true, name: false, location: false });
    expect(t.shopMessage).toBe("Cảm ơn bạn đã mua hàng");
    expect([t.itemCount, t.express, t.printedAt]).toEqual(Array(3).fill(false));
    expect([t.orderNotes, t.buyerNote, t.sellerNote]).toEqual([true, true, true]);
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
    expect(next.pickTable).toEqual({ on: true, sku: true, itemSku: false, variant: true, name: true, location: true });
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
    // Shopee mẫu Chuẩn chỉ chèn ở chân tem (anh Trung 10/12) → chỉ đơn của hãng CÓ chân tem (SPX) mới vào đường vẽ;
    // hãng không có chân tem (Giao Hàng Nhanh) / chưa có khuôn (không rõ hãng) in nguyên phiếu sàn, KHÔNG đếm lỗi.
    const spx = order("SHOPEE", { shippingCarrierName: "SPX Express" });
    const list = [...orders(), spx, order("SHOPEE", { shippingCarrierName: "Giao Hàng Nhanh" })];
    const routes = routeOrders(set, list, { allowSampleMolds: false });
    const drawn = [...list.filter((o) => o.channel.channelName === "TIKTOK"), spx];
    expect(routes.blocks.map((b) => b.order.id).sort()).toEqual(drawn.map((o) => o.id).sort());
    expect(routes.notReady).toBe(1);
    expect(routes.legacy).toEqual([]);
    // Cùng shop, không có dòng nhắn, đơn SPX không có ghi chú → không có gì để chèn → không vào đường vẽ.
    const plain = routeOrders(emptySet({ defaultTemplate: NEW_ON }), [order("SHOPEE", { shippingCarrierName: "SPX Express" })], { allowSampleMolds: false });
    expect(plain.blocks).toEqual([]);
    expect(plain.notReady).toBe(0);
    // Shop chọn mẫu CÓ BẢNG SẢN PHẨM (hai mẫu ô ghi chú, Rút gọn): không thuộc luật trên → đơn của MỌI hãng đã có khuôn
    // đều vào đường vẽ — kể cả hãng chưa đo ô ghi chú riêng (Giao Hàng Nhanh: bảng in vào ô hàng hóa; khách báo 20/12:
    // đơn hỏa tốc và hãng khác in nguyên phiếu sàn). Hãng chưa có khuôn (Green SM) vẫn in nguyên phiếu sàn.
    const mixed = ["SPX Express", "Giao Hàng Nhanh", "SPX Instant", "GHN - Hàng Cồng Kềnh", "Viettel Post", "Điểm nhận hàng", "Green SM"].map((c) => order("SHOPEE", { shippingCarrierName: c }));
    for (const layout of ["trim1", "trim2", "compact"] as const) {
      const got = routeOrders(emptySet({ defaultTemplate: { ...NEW_ON, layout } }), mixed, { allowSampleMolds: false });
      expect(got.blocks.map((b) => b.order.shippingCarrierName), layout).toEqual(["SPX Express", "Giao Hàng Nhanh", "SPX Instant", "GHN - Hàng Cồng Kềnh", "Viettel Post", "Điểm nhận hàng"]);
      // Bảng sản phẩm còn bật trong bản mẫu của từng đơn (mẫu Chuẩn thì bị tắt vì không in bảng).
      expect(got.blocks.every((b) => b.template.pickTable.on), layout).toBe(true);
    }
    // Chèn đuôi phiếu GIỮ ô hàng hóa của sàn: hãng không có đuôi riêng thì như Chuẩn — đơn không có gì để chèn không vào đường vẽ.
    const tail = routeOrders(emptySet({ defaultTemplate: { ...NEW_ON, layout: "tail" } }), mixed, { allowSampleMolds: false });
    expect(tail.blocks.map((b) => b.order.shippingCarrierName)).toEqual(["SPX Express"]);
  });

  it("có khuôn (máy dev với tem mẫu): mọi sàn đi bộ khối mới, gian có mẫu riêng dùng mẫu riêng", () => {
    const own = { ...NEW_ON, shopMessage: "Gian riêng" };
    const set = emptySet({ defaultTemplate: NEW_ON, overrides: new Map([["rieng", own]]), legacy: { TIKTOK: OLD_ON } });
    const list = [...orders(), order("SHOPEE", { channel: { channelName: "SHOPEE", labelTemplateId: "rieng" } })];
    const routes = routeOrders(set, list, { allowSampleMolds: true });
    expect(routes.legacy).toEqual([]);
    expect(routes.notReady).toBe(0);
    // Đơn Shopee theo mẫu Mặc định (không dòng nhắn, đơn không ghi chú) không có gì để chèn ở chân tem → không vào.
    expect(routes.blocks.map((b) => b.order.channel.channelName)).toEqual(["TIKTOK", "TIKTOK", "LAZADA", "SHOPEE"]);
    expect(routes.blocks[3].template.shopMessage).toBe("Gian riêng");
    // Tem Shopee Chuẩn không in bảng → bản mẫu của đơn đã tắt bảng (khỏi đọc vị trí kệ).
    expect(routes.blocks[3].template.pickTable.on).toBe(false);
    expect(routes.blocks[0].template.shopMessage).toBe("");
    expect(routes.blocks[0].template.pickTable.on).toBe(true);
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
    const a = order("TIKTOK");
    const b = order("TIKTOK", { channel: { channelName: "TIKTOK", labelTemplateId: "vt" } });
    // Shopee mẫu Chuẩn không in bảng → dù gian bật cột vị trí và đơn có ghi chú (được chèn ở chân tem), không cần đọc kệ.
    const c = order("SHOPEE", { sellerNote: "Tặng kèm 1 móc khóa", channel: { channelName: "SHOPEE", labelTemplateId: "vt" } });
    const routes = routeOrders(set, [a, b, c], { allowSampleMolds: true });
    expect(routes.blocks).toHaveLength(3);
    expect(ordersNeedingLocation(routes).map((o) => o.id)).toEqual([b.id]);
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
    const list = [order("TIKTOK", { buyerNote: "Giao giờ hành chính giúp em" }), order("SHOPEE", { sellerNote: "Tặng kèm 1 móc khóa"}), order("LAZADA")];
    const single = new Map<string, Buffer>();
    for (const o of list) single.set(o.id, Buffer.from(await fakeLabel(o.channel.channelName, o)));
    const routes = routeOrders(emptySet({ defaultTemplate: NEW_ON }), list, { allowSampleMolds: true });
    const plans = await planAnnotations({ routes, single, locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts(list.map((o) => ({ label: single.get(o.id)!, annotate: plans.annotate.get(o.id) ?? null })));
    expect(merged.overlay).toEqual({ applied: 3, missed: 0 });
    expect(plans.stats).toEqual({ applied: 3, missed: 0, extraSheets: 0, truncatedNotes: 0, notReady: 0 });
    expect(await pagesOf(merged.pdf)).toBe(3);
  });

  it("đơn 45 dòng: bảng không vừa → có tờ kèm, đếm đúng số tờ (TikTok); Shopee mẫu Chuẩn không vẽ bảng nên không có tờ kèm", async () => {
    const big = order("TIKTOK", {
      items: Array.from({ length: 45 }, (_, i) => ({
        productName: `Sản phẩm số ${i + 1}`,
        channelSku: `SKU-${i + 1}`,
        quantity: 1,
        variantName: "Mặc định",
        externalId: String(i),
        productId: null,
      })),
    });
    const single = new Map([[big.id, Buffer.from(await fakeLabel("TIKTOK", big))]]);
    const routes = routeOrders(emptySet({ defaultTemplate: NEW_ON }), [big], { allowSampleMolds: true });
    const plans = await planAnnotations({ routes, single, locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts([{ label: single.get(big.id)!, annotate: plans.annotate.get(big.id) }]);
    expect(plans.stats.applied).toBe(1);
    expect(plans.stats.extraSheets).toBeGreaterThan(0);
    expect(await pagesOf(merged.pdf)).toBe(1 + plans.stats.extraSheets);
    // Cùng 45 dòng trên Shopee, đơn có ghi chú: chỉ chèn ghi chú ở chân tem, giữ đủ trang của sàn, không tờ kèm.
    const shopee = order("SHOPEE", { items: big.items, sellerNote: "Tặng kèm 1 móc khóa" });
    const label = Buffer.from(await fakeLabel("SHOPEE", shopee));
    const r2 = routeOrders(emptySet({ defaultTemplate: NEW_ON }), [shopee], { allowSampleMolds: true });
    const p2 = await planAnnotations({ routes: r2, single: new Map([[shopee.id, label]]), locationText: new Map(), allowSampleMolds: true });
    const m2 = await mergePdfParts([{ label, annotate: p2.annotate.get(shopee.id) }]);
    expect(p2.stats).toMatchObject({ applied: 1, missed: 0, extraSheets: 0 });
    expect(await pagesOf(m2.pdf)).toBe(await pagesOf(label));
  });

  it("tờ cỡ lạ (không khớp khuôn nào) → in NGUYÊN phiếu sàn, đếm 'chưa chèn được'", async () => {
    const o = order("TIKTOK");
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

// MẪU "CHỈ IN GHI CHÚ" (anh Trung 10/12/2026): công tắc riêng, bật sẵn cho mọi shop, chỉ Shopee. Điều phải giữ:
//   · shop KHÔNG bật tùy chỉnh (kể cả chưa từng lưu mẫu) → đơn Shopee CÓ ghi chú, hãng có chân tem, được in ghi chú
//     ở chân tem; đơn không có ghi chú / hãng khác / sàn khác không vào đường nào (tem không bị mở ra);
//   · ô hàng hóa của sàn không bị đụng, không tờ kèm, không tính "chưa chèn được".
describe("mẫu chỉ in ghi chú", () => {
  const SPX = "SPX Express";
  const noted = (platform: ChannelName, over: Partial<AnnotateOrder> = {}) =>
    order(platform, { shippingCarrierName: SPX, sellerNote: "Tặng kèm 1 móc khóa", ...over });

  it("hãng hiện trên màn cho shop bật in thêm: Shopee chỉ hãng có chân tem / mẫu khuyết (mẫu Chuẩn chỉ chèn ở đuôi), TikTok mọi hãng", () => {
    expect(annotatableCarriers("SHOPEE")).toEqual(["SPX Express", "SPX Express - Trong Ngày", "Điểm nhận hàng", "SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên"]);
    // Theo KIỂU MẪU đang chọn (20/12): mẫu có bảng sản phẩm in được với mọi hãng đã có khuôn; Chuẩn / Chèn đuôi phiếu chỉ hãng có chân tem.
    const footed = ["SPX Express", "SPX Express - Trong Ngày", "Điểm nhận hàng", "SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên"];
    const all = [...footed, "Giao Hàng Nhanh", "GHN - Hàng Cồng Kềnh", "Viettel Post"];
    expect(printableCarriers("SHOPEE", "inside")).toEqual(footed);
    expect(printableCarriers("SHOPEE", "tail")).toEqual(footed);
    for (const layout of ["trim1", "trim2", "compact"] as const) expect(printableCarriers("SHOPEE", layout), layout).toEqual(all);
    for (const layout of ["inside", "trim1"] as const) expect(printableCarriers("TIKTOK", layout)).toBeNull();
    expect(printableCarriers("LAZADA", "inside")).toBeNull();
    expect(annotatableCarriers("TIKTOK")).toBeNull();
    expect(annotatableCarriers("LAZADA")).toBeNull();
    expect(tailOnlyFor("SHOPEE", "inside", "SPX Express", { allowSample: false })).toEqual({ hasFooter: true });
    expect(tailOnlyFor("SHOPEE", "inside", "Giao Hàng Nhanh", { allowSample: false })).toEqual({ hasFooter: false });
    expect(tailOnlyFor("SHOPEE", "inside", "Hãng chưa đo", { allowSample: false })).toEqual({ hasFooter: false });
    // Mẫu có bảng sản phẩm (hai mẫu ô ghi chú, Rút gọn) KHÔNG thuộc luật — cả với khuôn chưa có chỗ riêng cho kiểu đó
    // (GHN: bảng in vào ô hàng hóa). Hãng chưa có khuôn thì vẫn "không có chân tem" (đằng nào cũng in nguyên phiếu sàn).
    expect(tailOnlyFor("SHOPEE", "trim1", "SPX Express", { allowSample: false })).toBeNull();
    expect(tailOnlyFor("SHOPEE", "trim1", "Giao Hàng Nhanh", { allowSample: false })).toBeNull();
    expect(tailOnlyFor("SHOPEE", "compact", "Viettel Post", { allowSample: false })).toBeNull();
    expect(tailOnlyFor("SHOPEE", "trim1", "Hãng chưa đo", { allowSample: false })).toEqual({ hasFooter: false });
    expect(tailOnlyFor("SHOPEE", "inside", "SPX Instant", { allowSample: false })).toEqual({ hasFooter: true });
    // Chèn đuôi phiếu / Rút gọn đã bật trên khuôn SPX → không thuộc luật; hãng không có hai kiểu đó (GHN) về Chuẩn → thuộc luật.
    expect(tailOnlyFor("SHOPEE", "tail", "SPX Express", { allowSample: false })).toBeNull();
    expect(tailOnlyFor("SHOPEE", "compact", "SPX Express - Trong Ngày", { allowSample: false })).toBeNull();
    expect(tailOnlyFor("SHOPEE", "tail", "Giao Hàng Nhanh", { allowSample: false })).toEqual({ hasFooter: false });
    expect(tailOnlyFor("TIKTOK", "inside", "J&T Express", { allowSample: false })).toBeNull();
  });

  it("sàn / hãng nào có mẫu này: PRODUCTION chỉ Shopee · SPX (khuôn có chân tem)", () => {
    expect(notesOnlyScope("SHOPEE", { allowSample: false })).toEqual({ carriers: ["SPX Express", "SPX Express - Trong Ngày", "Điểm nhận hàng", "SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên"] });
    expect(notesOnlyFits("SHOPEE", "SPX Instant", { allowSample: false })).toBe(true);
    expect(notesOnlyScope("TIKTOK", { allowSample: false })).toBeNull();
    expect(notesOnlyScope("LAZADA", { allowSample: false })).toBeNull();
    expect(notesOnlyFits("SHOPEE", "SPX Express - Trong Ngày", { allowSample: false })).toBe(true);
    expect(notesOnlyFits("SHOPEE", "Giao Hàng Nhanh", { allowSample: false })).toBe(false);
    expect(notesOnlyFits("SHOPEE", null, { allowSample: false })).toBe(false);
    expect(notesOnlyFits("TIKTOK", "J&T Express", { allowSample: false })).toBe(false);
  });

  it("shop CHƯA TỪNG lưu mẫu: đơn Shopee · SPX có ghi chú đi mẫu chỉ-ghi-chú; các đơn khác in nguyên phiếu sàn", () => {
    const a = noted("SHOPEE");
    const b = noted("SHOPEE", { sellerNote: null, buyerNote: "Gọi trước khi giao" });
    const plain = order("SHOPEE", { shippingCarrierName: SPX });
    const blank = noted("SHOPEE", { sellerNote: "   " });
    const ghn = noted("SHOPEE", { shippingCarrierName: "Giao Hàng Nhanh" });
    const tiktok = noted("TIKTOK", { shippingCarrierName: "J&T Express" });
    const routes = routeOrders(emptySet(), [a, plain, b, blank, ghn, tiktok], { allowSampleMolds: false });
    expect(routes.blocks.map((x) => [x.order.id, x.notesOnly])).toEqual([[a.id, true], [b.id, true]]);
    expect(routes.legacy).toEqual([]);
    expect(routes.notReady).toBe(0);
    // Mẫu cố định: chỉ còn hai loại ghi chú, không bảng / dấu / dòng nhắn.
    expect(routes.blocks[0].template).toEqual(notesOnlyTemplate(DEFAULT_PRINT_TEMPLATE));
    expect(buildBlocks(sampleFacts("K"), routes.blocks[0].template).map((c) => c.type)).toEqual(["note", "note"]);
  });

  it("shop tắt công tắc in ghi chú → không đơn nào được chèn; shop bật tùy chỉnh mà tắt công tắc → in các khối khác, không ghi chú", () => {
    const off = emptySet({ defaultTemplate: { ...DEFAULT_PRINT_TEMPLATE, orderNotes: false } });
    expect(routeOrders(off, [noted("SHOPEE")], { allowSampleMolds: false }).blocks).toEqual([]);
    const custom = emptySet({ defaultTemplate: { ...NEW_ON, orderNotes: false } });
    // Shopee mẫu Chuẩn chỉ chèn ghi chú / dòng nhắn ở chân tem: công tắc ghi chú tắt + không dòng nhắn → không chèn gì.
    const routes = routeOrders(custom, [noted("SHOPEE"), noted("TIKTOK")], { allowSampleMolds: false });
    expect(routes.blocks.map((x) => [x.order.channel.channelName, x.notesOnly])).toEqual([["TIKTOK", undefined]]);
    expect(buildBlocks(sampleFacts("K"), routes.blocks[0].template).some((c) => c.type === "note")).toBe(false);
    // Có dòng nhắn thì đơn Shopee · SPX vào đường vẽ (chèn dòng nhắn ở chân tem), vẫn không có ghi chú.
    const msg = routeOrders(emptySet({ defaultTemplate: { ...NEW_ON, orderNotes: false, shopMessage: "Xin cảm ơn" } }), [noted("SHOPEE")], { allowSampleMolds: false });
    expect(msg.blocks).toHaveLength(1);
    expect(buildBlocks(sampleFacts("K"), msg.blocks[0].template).some((c) => c.type === "note")).toBe(false);
  });

  it("shop còn mẫu cũ của app (chỉ TikTok): TikTok vẫn chèn bảng gọn, đơn Shopee có ghi chú được in ghi chú", () => {
    const tiktok = order("TIKTOK");
    const shopee = noted("SHOPEE");
    const routes = routeOrders(emptySet({ legacy: { TIKTOK: OLD_ON } }), [tiktok, shopee], { allowSampleMolds: false });
    expect(routes.legacy.map((g) => g.orders.map((o) => o.id))).toEqual([[tiktok.id]]);
    expect(routes.blocks.map((x) => [x.order.id, x.notesOnly])).toEqual([[shopee.id, true]]);
  });

  it("gian có mẫu riêng đang tắt in ghi chú → theo mẫu riêng, không theo mẫu Mặc định", () => {
    const set = emptySet({
      defaultTemplate: DEFAULT_PRINT_TEMPLATE,
      overrides: new Map([["rieng", { ...DEFAULT_PRINT_TEMPLATE, orderNotes: false }]]),
    });
    const own = noted("SHOPEE", { channel: { channelName: "SHOPEE", labelTemplateId: "rieng" } });
    const other = noted("SHOPEE");
    expect(routeOrders(set, [own, other], { allowSampleMolds: false }).blocks.map((x) => x.order.id)).toEqual([other.id]);
  });

  it("vẽ thật trên tem mẫu: ghi chú vào chân tem, vẫn một tờ, không tờ kèm, không tính 'chưa chèn được'", async () => {
    const o = noted("SHOPEE", { buyerNote: "Giao giờ hành chính, gọi trước khi giao giúp em" });
    const label = Buffer.from(
      await buildFakeLabelPdf({
        platform: "SHOPEE",
        shopName: "Shop Mẫu",
        orderCode: o.orderCode,
        trackingCode: o.trackingCode ?? "MAU",
        carrierName: SPX,
        items: o.items.map((i) => ({ name: i.productName, variant: i.variantName ?? null, sku: i.channelSku ?? "", quantity: i.quantity })),
      })
    );
    const routes = routeOrders(emptySet(), [o], { allowSampleMolds: true });
    expect(routes.blocks).toHaveLength(1);
    const plans = await planAnnotations({ routes, single: new Map([[o.id, label]]), locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts([{ label, annotate: plans.annotate.get(o.id) }]);
    expect(plans.stats).toEqual({ applied: 1, missed: 0, extraSheets: 0, truncatedNotes: 0, notReady: 0 });
    expect((await PDFDocument.load(merged.pdf)).getPageCount()).toBe(1);
    // Tệp đã đổi (có chữ vẽ thêm) nhưng tệp GỐC của sàn không bị sửa.
    expect(merged.pdf.length).not.toBe(label.length);
  });

  it("tờ cỡ lạ (không khớp khuôn) ở mẫu chỉ-ghi-chú → in nguyên phiếu sàn, KHÔNG tính là lỗi", async () => {
    const o = noted("SHOPEE");
    const odd = await PDFDocument.create();
    odd.addPage([500, 700]);
    const label = Buffer.from(await odd.save());
    const routes = routeOrders(emptySet(), [o], { allowSampleMolds: true });
    const plans = await planAnnotations({ routes, single: new Map([[o.id, label]]), locationText: new Map(), allowSampleMolds: true });
    const merged = await mergePdfParts([{ label, annotate: plans.annotate.get(o.id) }]);
    expect(merged.overlay).toEqual({ applied: 0, missed: 0 });
    expect(plans.stats.missed).toBe(0);
  });

  it("lưu mẫu từ app bản chưa biết công tắc (không gửi orderNotes) → giữ giá trị đang lưu", () => {
    const saved = { ...DEFAULT_PRINT_TEMPLATE, orderNotes: false };
    const fromApp: Record<string, unknown> = { ...DEFAULT_PRINT_TEMPLATE, enabled: true };
    delete fromApp.orderNotes;
    expect(parsePrintTemplateForSave(fromApp, saved).orderNotes).toBe(false);
    expect(parsePrintTemplateForSave({ ...fromApp, orderNotes: true }, saved).orderNotes).toBe(true);
    // Dữ liệu cũ trong database chưa có trường này → mặc định BẬT.
    expect(parsePrintTemplate({ enabled: false }).orderNotes).toBe(true);
  });
});
