import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { LABEL_MOLDS, type LabelMold } from "../../../config/label-molds";
import {
  buildFakeLabelPdf,
  FAKE_CONTENT_BOX_HEIGHT,
  FAKE_CONTENT_BOX_TOP,
  FAKE_SPX,
  FAKE_TIKTOK_TABLE_TOP,
} from "../../fulfillment/fake-label-pdf";
import { anchorKey, codeBoxes, pieceReport, readLabelGeometry } from "../molds/measure";
import { layoutCarriers, moldFitsCarrier, moldPlacement, platformHasMold, platformLayouts, realMoldCarriers, resolveMold, trimZone } from "../molds/resolve";
import type { OrderFacts } from "../order-facts";
import { embedPrintFonts, pdfMeasurer } from "../paint-pdf";
import { renderOrderLabel } from "../render";
import { previewOps } from "../preview";
import { PRINT_SAMPLES } from "../samples";
import { DEFAULT_PRINT_TEMPLATE, type PrintTemplate } from "../template/schema";
import { expectInside } from "./helpers";

const A6 = { width: 297.64, height: 419.53 };
const ON: PrintTemplate = { ...DEFAULT_PRINT_TEMPLATE, enabled: true };
const FULL: PrintTemplate = {
  ...ON,
  pickTable: { on: true, sku: true, itemSku: true, variant: true, name: true, location: true },
  printedAt: true,
  shopMessage: "Hàng dễ vỡ, quay video khi mở hàng giúp shop",
};
const PLATFORMS = [ChannelName.TIKTOK, ChannelName.SHOPEE, ChannelName.LAZADA];

const fakeLabel = (platform: ChannelName, facts: OrderFacts) =>
  buildFakeLabelPdf({
    platform,
    shopName: "Shop Mẫu",
    orderCode: facts.orderCode,
    trackingCode: facts.trackingCode ?? "MAU",
    carrierName: "Hãng mẫu",
    items: facts.lines.map((l) => ({ name: l.name, variant: l.variant, sku: l.sku ?? "", quantity: l.quantity })),
  });

async function render(platform: ChannelName, facts: OrderFacts, template: PrintTemplate, allowSampleMolds = true) {
  const labelPdf = await fakeLabel(platform, facts);
  const sourcePages = (await PDFDocument.load(labelPdf)).getPageCount();
  const out = await PDFDocument.create();
  const fonts = await embedPrintFonts(out);
  const result = await renderOrderLabel(out, fonts, { labelPdf, platform, facts, template, allowSampleMolds });
  const bytes = await out.save();
  const saved = await PDFDocument.load(bytes);
  return { result, pages: saved.getPageCount(), sourcePages, fonts, bytes };
}

const sample = (key: string) => PRINT_SAMPLES.find((s) => s.key === key)!.facts;

describe("khuôn tem mẫu khớp tem mẫu", () => {
  it("vùng TikTok = bảng sản phẩm của tem mẫu; vùng Lazada = ô Nội dung hàng; vùng Shopee = khuôn SPX thật", () => {
    const tiktok = LABEL_MOLDS.find((m) => m.key === "sample-tiktok-packing-slip")!;
    // Khung TikTok kẻ thẳng mép khung tem; bảng sản phẩm của sàn (đỉnh FAKE_TIKTOK_TABLE_TOP) nằm trong phần phủ trắng.
    expect(tiktok.wipe![0].top).toBeGreaterThanOrEqual(FAKE_TIKTOK_TABLE_TOP);
    expect(tiktok.wipe![0].top).toBeLessThan(tiktok.zone.top);
    const lazada = LABEL_MOLDS.find((m) => m.key === "sample-lazada-content-box")!;
    expect(lazada.zone.top).toBeCloseTo(FAKE_CONTENT_BOX_TOP, 2);
    expect(lazada.zone.top - lazada.zone.bottom).toBeCloseTo(FAKE_CONTENT_BOX_HEIGHT, 2);
    const shopee = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
    expect(shopee.zone).toEqual(LABEL_MOLDS.find((m) => m.key === "shopee-spx-express")!.zone);
    // Đuôi phiếu của tem Shopee mẫu nằm DƯỚI số tiền thu — không che tiền thu hộ.
    expect(shopee.tail!.top).toBeLessThan(FAKE_SPX.codBaseline);
  });

  it("mọi mảnh giữ + khung của kiểu Rút gọn / Chèn đuôi nằm trong trang, mảnh giữ không đè lên khung", () => {
    for (const mold of LABEL_MOLDS) {
      for (const zone of [mold.tail, mold.compact?.zone]) {
        if (!zone) continue;
        expect(zone.left).toBeGreaterThanOrEqual(0);
        expect(zone.bottom).toBeGreaterThanOrEqual(0);
        expect(zone.right).toBeLessThanOrEqual(mold.page.width);
        expect(zone.top).toBeLessThanOrEqual(mold.page.height);
      }
      for (const piece of mold.compact?.keep ?? []) {
        const w = (piece.from.right - piece.from.left) * (piece.scale ?? 1);
        const h = (piece.from.top - piece.from.bottom) * (piece.scale ?? 1);
        const placed = { left: piece.to.left, bottom: piece.to.bottom, right: piece.to.left + w, top: piece.to.bottom + h };
        expect(placed.right, mold.key).toBeLessThanOrEqual(mold.page.width + 0.01);
        expect(placed.top, mold.key).toBeLessThanOrEqual(mold.page.height + 0.01);
        const z = mold.compact!.zone;
        const overlap = placed.left < z.right && placed.right > z.left && placed.bottom < z.top && placed.top > z.bottom;
        expect(overlap, `${mold.key}: mảnh giữ đè lên khung`).toBe(false);
      }
    }
  });

  it("moldPlacement: kiểu chưa đo / còn thử trên khuôn → về inside; platformLayouts chỉ kể kiểu in ra được", () => {
    const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
    expect(moldPlacement(spx, "inside")).toEqual({ layout: "inside", requested: "inside", zone: spx.zone, wipe: [], compact: null, footer: spx.footer, trim: null });
    expect(moldPlacement(spx, "tail")).toEqual({ layout: "tail", requested: "tail", zone: spx.tail, wipe: [], compact: null, footer: null, trim: null });
    expect(moldPlacement(spx, "compact").compact!.keep.length).toBeGreaterThanOrEqual(5);
    // Khuôn thật SPX: Chèn đuôi phiếu + Rút gọn ĐÃ BẬT (10/12) → đường in dùng thật.
    const real = LABEL_MOLDS.find((m) => m.key === "shopee-spx-express")!;
    expect(real.trialLayouts).toBeUndefined();
    expect(moldPlacement(real, "tail")).toEqual({ layout: "tail", requested: "tail", zone: real.tail, wipe: [], compact: null, footer: null, trim: null });
    expect(moldPlacement(real, "compact")).toEqual({ layout: "compact", requested: "compact", zone: real.compact!.zone, wipe: [], compact: real.compact, footer: null, trim: null });
    // Cờ thử theo từng kiểu vẫn tắt được: kiểu còn thử thì đường in về Chuẩn, chỉ script đo dùng.
    const onTrial: LabelMold = { ...real, trialLayouts: ["tail", "compact"] };
    expect(moldPlacement(onTrial, "tail")).toEqual({ layout: "inside", requested: "tail", zone: real.zone, wipe: [], compact: null, footer: real.footer, trim: null });
    expect(moldPlacement(onTrial, "compact").layout).toBe("inside");
    expect(moldPlacement(onTrial, "tail", { allowTrial: true }).layout).toBe("tail");
    expect(moldPlacement(onTrial, "compact", { allowTrial: true }).layout).toBe("compact");
    expect(platformLayouts(ChannelName.SHOPEE, { allowSample: false, molds: [onTrial] })).toEqual(["inside", "trim1", "trim2"]);
    const ghn = LABEL_MOLDS.find((m) => m.key === "shopee-ghn")!;
    expect(moldPlacement(ghn, "compact", { allowTrial: true }).layout).toBe("inside");
    // Mẫu khuyết SPX ĐÃ BẬT (10/12): đường in dùng thật. TikTok một mẫu còn THỬ: đường in về Chuẩn, chỉ script đo dùng.
    expect(moldPlacement(real, "trim1")).toEqual({ layout: "trim1", requested: "trim1", zone: real.zone, wipe: [], compact: null, footer: real.footer, trim: real.trims!.trim1 });
    expect(moldPlacement(real, "trim2").trim).toEqual(real.trims!.trim2);
    // Ô ghi chú RIÊNG mới có trên tem SPX Express / Trong Ngày / Instant; Giao Hàng Nhanh chưa đo → shop chọn mẫu ô ghi
    // chú thì đơn GHN in bảng vào ô hàng hóa, ghi chú nằm cùng ô (writesGoodsBox), không có ô ghi chú riêng.
    expect(layoutCarriers(ChannelName.SHOPEE, "trim1", { allowSample: false })).toEqual(["SPX Express", "SPX Express - Trong Ngày", "SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên"]);
    expect(layoutCarriers(ChannelName.SHOPEE, "trim2", { allowSample: false })).toEqual(["SPX Express", "SPX Express - Trong Ngày", "SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên"]);
    expect(layoutCarriers(ChannelName.SHOPEE, "tail", { allowSample: false })).toEqual(["SPX Express", "SPX Express - Trong Ngày"]);
    expect(layoutCarriers(ChannelName.SHOPEE, "compact", { allowSample: false })).toEqual(["SPX Express", "SPX Express - Trong Ngày"]);
    expect(layoutCarriers(ChannelName.SHOPEE, "trim1", { allowSample: true })).toBeNull();
    // TikTok: mẫu khuyết chỉ có trên khuôn J&T Express (ĐÃ BẬT 10/12); khuôn chung cho hãng khác không có.
    const tiktokReal = LABEL_MOLDS.find((m) => m.key === "tiktok-jt")!;
    expect(LABEL_MOLDS.find((m) => m.key === "tiktok-packing-slip")!.trims).toBeUndefined();
    expect(tiktokReal.trialLayouts).toBeUndefined();
    expect(tiktokReal.trial).toBeUndefined();
    expect(moldPlacement(tiktokReal, "inside").wipe).toEqual(tiktokReal.wipe);
    expect(moldPlacement(tiktokReal, "trim1").trim).toEqual(tiktokReal.trims!.trim1);
    expect(moldPlacement(tiktokReal, "trim2").layout).toBe("trim2");
    // Kiểu khuôn J&T chưa đo (đuôi phiếu / rút gọn) → về Chuẩn.
    expect(moldPlacement(tiktokReal, "compact").layout).toBe("inside");
    expect(layoutCarriers(ChannelName.TIKTOK, "trim1", { allowSample: false })).toEqual(["J&T Express"]);
    expect(layoutCarriers(ChannelName.TIKTOK, "trim2", { allowSample: false })).toEqual(["J&T Express"]);
    // Khuyết 1: khung ghi chú nằm trọn TRÊN khung bảng, chung nét kẻ đáy tem, không chồng nhau.
    expect(tiktokReal.trims!.trim1!.notes.bottom).toBe(tiktokReal.zone.top);
    // Khuyết 2: ô ghi chú hình chữ L ôm ô mã QR nhỏ, kéo xuống dưới đáy tem → khung bảng thu lại, chung một nét kẻ;
    // góc khuyết = đúng ô mã QR (mép phải 59,3 nằm trong góc khuyết, phần xóa không đụng).
    const t2 = tiktokReal.trims!.trim2!;
    expect(trimZone(moldPlacement(tiktokReal, "trim2", { allowTrial: true }), t2)).toEqual(t2.zone);
    expect(t2.notes.bottom).toBe(t2.zone!.top);
    expect(t2.notes.left).toBe(tiktokReal.zone.left);
    expect(t2.notes.left + t2.notch!.width).toBeGreaterThan(59.3);
    expect(t2.notes.top - t2.notch!.height).toBe(tiktokReal.zone.top);
    expect(t2.zone!.top).toBeLessThan(tiktokReal.zone.top);
    expect(Math.min(...t2.cover.filter((c) => c.top > 140).map((c) => c.left))).toBeGreaterThan(59.3);
    expect(trimZone(moldPlacement(tiktokReal, "trim1", { allowTrial: true }), tiktokReal.trims!.trim1!)).toEqual(tiktokReal.zone);
    expect(moldPlacement(ghn, "trim1", { allowTrial: true }).layout).toBe("inside");
    expect(moldPlacement(spx, "trim2")).toEqual({ layout: "trim2", requested: "trim2", zone: spx.zone, wipe: [], compact: null, footer: spx.footer, trim: spx.trims!.trim2 });
    // Production: Shopee đủ năm kiểu (đuôi phiếu / rút gọn chỉ trên khuôn SPX), TikTok Chuẩn + hai mẫu khuyết; sàn chưa có khuôn → rỗng.
    expect(platformLayouts(ChannelName.SHOPEE, { allowSample: false })).toEqual(["inside", "tail", "compact", "trim1", "trim2"]);
    expect(platformLayouts(ChannelName.TIKTOK, { allowSample: false })).toEqual(["inside", "trim1", "trim2"]);
    expect(platformLayouts(ChannelName.LAZADA, { allowSample: false })).toEqual([]);
    expect(platformLayouts(ChannelName.SHOPEE, { allowSample: true })).toEqual(["inside", "tail", "compact", "trim1", "trim2"]);
    expect(platformLayouts(ChannelName.TIKTOK, { allowSample: true })).toEqual(["inside", "trim1", "trim2"]);
    expect(platformLayouts(ChannelName.LAZADA, { allowSample: true })).toEqual(["inside"]);
  });

  it("production (không dùng khuôn mẫu): TikTok mọi hãng, Shopee chỉ hãng đã đo, Lazada chưa có khuôn", () => {
    const real = { allowSample: false };
    const TIKTOK_PAGE = { width: 298, height: 420 };
    const SHOPEE_PAGE = { width: 297.1, height: 419 };
    expect(platformHasMold(ChannelName.TIKTOK, real)).toBe(true);
    expect(platformHasMold(ChannelName.SHOPEE, real)).toBe(true);
    expect(platformHasMold(ChannelName.LAZADA, real)).toBe(false);
    // Tem TikTok khác nhau theo HÃNG: J&T Express (mọi loại giao) có khuôn riêng — ĐÃ BẬT, đường in dùng thật.
    // Hãng khác (và đơn chưa rõ hãng) dùng khuôn chung.
    for (const carrier of ["Standard shipping · J&T Express", "Next-day delivery · J&T Express", "Bulky shipping · J&T Express", "J&T Express"]) {
      expect(resolveMold(ChannelName.TIKTOK, TIKTOK_PAGE, { ...real, carrier })?.key).toBe("tiktok-jt");
    }
    for (const carrier of ["Standard shipping · GHN", "Standard shipping · Viettel Post", "Next-day delivery · BEST Express"]) {
      expect(resolveMold(ChannelName.TIKTOK, TIKTOK_PAGE, { ...real, carrier })?.key).toBe("tiktok-packing-slip");
    }
    // Khuôn J&T: khung hẹp hơn khuôn chung (thẳng mép khung tem), phần phủ trắng trùm trọn khung của khuôn chung.
    const jt = LABEL_MOLDS.find((m) => m.key === "tiktok-jt")!;
    const general = LABEL_MOLDS.find((m) => m.key === "tiktok-packing-slip")!;
    expect(jt.zone.left).toBeGreaterThan(general.zone.left);
    expect(jt.zone.right).toBeLessThan(general.zone.right);
    expect(jt.wipe![0]).toMatchObject({ left: general.zone.left, right: general.zone.right, bottom: general.zone.bottom });
    expect(jt.wipe![0].top).toBeGreaterThanOrEqual(general.zone.top);
    expect(jt.wipe![0].top).toBeLessThan(jt.zone.top);
    expect(realMoldCarriers(ChannelName.TIKTOK)).toBeNull();
    expect(resolveMold(ChannelName.TIKTOK, TIKTOK_PAGE, { ...real, carrier: null })?.key).toBe("tiktok-packing-slip");
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "SPX Express" })?.key).toBe("shopee-spx-express");
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "Giao Hàng Nhanh" })?.key).toBe("shopee-ghn");
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "SPX Instant" })?.key).toBe("shopee-spx-instant");
    for (const carrier of ["SPX - Hàng Cồng Kềnh", "VTP - Hàng Cồng Kềnh", "Green SM", "VNPost Nhanh", null]) {
      expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier })).toBeNull();
    }
    expect(resolveMold(ChannelName.LAZADA, A6, { ...real, carrier: "J&T VN" })).toBeNull();
    // Khổ trang lạ (A5, tem 100 × 150 xoay ngang…) → không vẽ.
    expect(resolveMold(ChannelName.TIKTOK, { width: 420, height: 595 }, real)).toBeNull();
    expect(realMoldCarriers(ChannelName.SHOPEE)).toEqual(["SPX Express", "SPX Express - Trong Ngày", "Điểm nhận hàng", "SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên", "Giao Hàng Nhanh", "GHN - Hàng Cồng Kềnh", "Viettel Post"]);
    expect(realMoldCarriers(ChannelName.TIKTOK)).toBeNull();
    expect(realMoldCarriers(ChannelName.LAZADA)).toBeNull();
    // Máy dev / xem trước (cho dùng khuôn mẫu) vẫn gặp khuôn mẫu trước.
    for (const p of PLATFORMS) expect(resolveMold(p, A6, { allowSample: true })?.sampleOnly).toBe(true);
  });

  it("ĐƯỜNG IN THẬT — ba hãng Shopee bật 10/12: SPX Trong Ngày dùng CHUNG khuôn SPX Express, GHN Hàng Cồng Kềnh và Viettel Post có khuôn riêng", () => {
    const real = { allowSample: false };
    const SHOPEE_PAGE = { width: 297.1, height: 419 };
    // SPX Trong Ngày: tem trùng SPX Express → một khuôn, kể cả chân tem và hai mẫu khuyết.
    const sameDay = resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "SPX Express - Trong Ngày" })!;
    expect(sameDay.key).toBe("shopee-spx-express");
    expect(moldPlacement(sameDay, "inside").footer).not.toBeNull();
    expect(moldPlacement(sameDay, "trim2").trim).not.toBeNull();
    expect(LABEL_MOLDS.some((m) => m.key === "shopee-spx-same-day")).toBe(false);
    // Hai khuôn riêng: không còn cờ thử, không có chân tem / mẫu khuyết (tem không có chỗ trống ở chân).
    for (const [carrier, key] of [
      ["GHN - Hàng Cồng Kềnh", "shopee-ghn-bulky"],
      ["Viettel Post", "shopee-viettel-post"],
    ] as const) {
      const mold = resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier })!;
      expect(mold.key).toBe(key);
      expect(mold.trial).toBeUndefined();
      expect(moldPlacement(mold, "trim1")).toMatchObject({ layout: "inside", footer: null, trim: null });
      expect(mold.zone.left).toBeGreaterThan(0);
      expect(mold.zone.right).toBeLessThan(mold.page.width);
      expect(mold.zone.top - mold.zone.bottom).toBeGreaterThan(100);
      expect(mold.zone.right - mold.zone.left).toBeGreaterThan(190);
    }
    // Tên gần giống KHÔNG được kéo theo: so đúng tên hãng.
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "VTP - Hàng Cồng Kềnh" })).toBeNull();
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "SPX - Hàng Cồng Kềnh" })).toBeNull();
    // Hai hãng đã chạy từ trước không đổi khuôn.
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "SPX Express" })?.key).toBe("shopee-spx-express");
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "Giao Hàng Nhanh" })?.key).toBe("shopee-ghn");
    // Không còn khuôn thật nào ở chế độ thử cả khuôn.
    expect(LABEL_MOLDS.filter((m) => m.trial).map((m) => m.key)).toEqual([]);
  });

  it("khuôn ghi hãng vận chuyển chỉ khớp ĐÚNG TÊN hãng; khuôn đang thử thì đường in bỏ qua", () => {
    const base = { platform: ChannelName.SHOPEE, page: A6, zone: { left: 10, bottom: 100, right: 200, top: 250 }, dropExtraPages: false, sampleOnly: false };
    const molds: LabelMold[] = [
      { ...base, key: "spx", carriers: ["SPX Express"] },
      { ...base, key: "ghn", carriers: ["Giao Hàng Nhanh"], zone: { left: 9, bottom: 103, right: 206, top: 267 } },
    ];
    const pick = (carrier: string | null) => resolveMold(ChannelName.SHOPEE, A6, { allowSample: false, molds, carrier })?.key ?? null;
    expect(pick("SPX Express")).toBe("spx");
    expect(pick("spx  express")).toBe("spx");
    expect(pick("Giao Hàng Nhanh")).toBe("ghn");
    expect(pick("Giao Hang Nhanh")).toBe("ghn");
    // Hãng chưa đo — kể cả tên chỉ khác phần đuôi — không được mượn khuôn hãng khác.
    expect(pick("SPX Express - Trong Ngày")).toBeNull();
    expect(pick("GHN - Hàng Cồng Kềnh")).toBeNull();
    expect(pick("Viettel Post")).toBeNull();
    expect(pick(null)).toBeNull();
    expect(moldFitsCarrier({ ...base, key: "any" }, null)).toBe(true);

    const trial: LabelMold[] = [{ ...base, key: "thu", trial: true }];
    expect(resolveMold(ChannelName.SHOPEE, A6, { allowSample: true, molds: trial })).toBeNull();
    expect(platformHasMold(ChannelName.SHOPEE, { allowSample: true, molds: trial })).toBe(false);
  });

  it("khuôn thật trong sổ: khung nằm trong trang, khuôn Shopee nào cũng ghi hãng vận chuyển", () => {
    const real = LABEL_MOLDS.filter((m) => !m.sampleOnly);
    expect(real.length).toBeGreaterThan(0);
    for (const m of real) {
      expect(m.zone.left).toBeGreaterThanOrEqual(0);
      expect(m.zone.bottom).toBeGreaterThanOrEqual(0);
      expect(m.zone.right).toBeLessThanOrEqual(m.page.width);
      expect(m.zone.top).toBeLessThanOrEqual(m.page.height);
      expect(m.zone.right - m.zone.left).toBeGreaterThan(150);
      expect(m.zone.top - m.zone.bottom).toBeGreaterThan(90);
      if (m.platform === ChannelName.SHOPEE) expect(m.carriers?.length ?? 0).toBeGreaterThan(0);
    }
    expect(new Set(real.map((m) => m.key)).size).toBe(real.length);
  });

  it("resolveMold: đúng sàn + đúng cỡ trang; lệch cỡ hoặc gian cửa hàng → null", () => {
    expect(resolveMold(ChannelName.SHOPEE, A6, { allowSample: true })?.key).toBe("sample-shopee-spx");
    expect(resolveMold(ChannelName.SHOPEE, { width: 298.5, height: 420 }, { allowSample: true })).not.toBeNull();
    expect(resolveMold(ChannelName.SHOPEE, { width: 283, height: 425 }, { allowSample: true })).toBeNull();
    expect(resolveMold(ChannelName.OFFLINE, A6, { allowSample: true })).toBeNull();
  });
});

describe("renderOrderLabel — bộ đơn mẫu × 3 sàn × 2 mẫu in", () => {
  for (const platform of PLATFORMS) {
    for (const [name, template] of [["mặc định", ON], ["đầy đủ", FULL]] as const) {
      it(`${platform} · mẫu ${name}: mọi ca vẽ được, không lệnh nào lọt khung, số tờ đúng`, async () => {
        for (const s of PRINT_SAMPLES) {
          const { result, pages, sourcePages, fonts } = await render(platform, s.facts, template);
          if (platform === ChannelName.SHOPEE) {
            // Mẫu Chuẩn của Shopee GIỮ NGUYÊN ô hàng hóa của sàn (anh Trung 10/12): chỉ chèn ghi chú của đơn + dòng
            // nhắn của shop ở chân tem; không bảng, không dấu, không tờ kèm, không bỏ trang nào của sàn.
            const hasTail = Boolean(s.facts.buyerNote?.trim() || s.facts.sellerNote?.trim() || template.shopMessage.trim());
            expect(result.applied, `ca ${s.key}`).toBe(hasTail);
            expect(result.composed, `ca ${s.key}`).toBeNull();
            expect(result.extraSheets, `ca ${s.key}`).toBe(0);
            expect(pages, `ca ${s.key}`).toBe(sourcePages);
            if (hasTail) expectInside(result.footer!, pdfMeasurer(fonts));
            else expect(result.skipped, `ca ${s.key}`).toBe("empty");
            continue;
          }
          expect(result.applied, `ca ${s.key}`).toBe(true);
          const c = result.composed!;
          expectInside(c, pdfMeasurer(fonts));
          // Tem TikTok mẫu có trang tràn của bảng sàn → bị bỏ; sàn khác giữ nguyên số trang.
          const labelPages = platform === ChannelName.TIKTOK ? 1 : sourcePages;
          expect(pages, `ca ${s.key}`).toBe(labelPages + result.extraSheets);
          // Một tờ là mặc định: chỉ ca bảng tràn mới có tờ kèm, và ngược lại.
          expect(result.extraSheets > 0, `ca ${s.key}`).toBe(c.overflow);
          if (!c.overflow) expect(c.table?.rows, `ca ${s.key}`).toBe(s.facts.lines.length);
        }
      });
    }
  }

  it("ca thường gặp (1, 3, 8 dòng) gọn trong MỘT tờ ở cả ba sàn; 45 dòng thì có tờ kèm — trừ Shopee mẫu Chuẩn (không vẽ bảng nên không bao giờ có tờ kèm)", async () => {
    for (const platform of PLATFORMS) {
      for (const key of ["A", "B", "C", "D", "G", "H", "I", "K", "L", "M", "N"]) {
        const { result } = await render(platform, sample(key), ON);
        expect(result.extraSheets, `${platform} ca ${key}`).toBe(0);
      }
      const big = await render(platform, sample("F"), ON);
      if (platform === ChannelName.SHOPEE) {
        expect(big.result.composed).toBeNull();
        expect(big.result.extraSheets).toBe(0);
        expect(big.pages).toBe(big.sourcePages);
        continue;
      }
      expect(big.result.composed!.overflow).toBe(true);
      expect(big.result.extraSheets).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("kiểu mẫu: Chèn đuôi phiếu và Rút gọn (tem mẫu)", () => {
  const words = async (bytes: Uint8Array) => {
    const page = (await readLabelGeometry(bytes)).pages[0];
    return { page, text: page.lines.map((l) => anchorKey(l.text)).join("|") };
  };

  it("Chèn đuôi phiếu (Shopee): khung ở đuôi tờ, ô Nội dung hàng + tiền thu của sàn còn nguyên, ô chữ ký bị che", async () => {
    const { result, pages, bytes } = await render(ChannelName.SHOPEE, sample("C"), { ...ON, layout: "tail" });
    expect(result.applied).toBe(true);
    expect(result.layout).toBe("tail");
    const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
    expect(result.composed!.frame).toEqual({ width: spx.tail!.right - spx.tail!.left, height: spx.tail!.top - spx.tail!.bottom });
    expect(pages).toBe(1 + result.extraSheets);
    const { text } = await words(bytes);
    expect(text).toContain("noidunghang");
    expect(text).toContain("tienthunguoinhan");
  });

  it("Rút gọn (Shopee): một trang mới cùng khổ, khung chú thích = khung rút gọn của khuôn, trang gốc nhúng một lần", async () => {
    const { result, pages, bytes } = await render(ChannelName.SHOPEE, sample("C"), { ...ON, layout: "compact" });
    expect(result.applied).toBe(true);
    expect(result.layout).toBe("compact");
    expect(pages).toBe(1 + result.extraSheets);
    const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
    const zone = spx.compact!.zone;
    expect(result.composed!.frame).toEqual({ width: zone.right - zone.left, height: zone.top - zone.bottom });
    const { page, text } = await words(bytes);
    expect(page.width).toBeCloseTo(A6.width, 1);
    expect(page.height).toBeCloseTo(A6.height, 1);
    expect(text).toContain("mavandon:");
    // Trang gốc nhúng MỘT lần rồi vẽ lại qua khung cắt → tệp rút gọn không nặng hơn tệp Chuẩn là mấy (tệp Chuẩn có
    // chèn chữ: đơn mẫu có ghi chú — mẫu Chuẩn của Shopee chỉ chèn ở chân tem).
    const inside = await render(ChannelName.SHOPEE, sample("O"), ON);
    expect(inside.result.applied).toBe(true);
    expect(bytes.length).toBeLessThan(inside.bytes.length * 1.3);
  });

  it("đơn 45 dòng: Chuẩn (Shopee) không vẽ bảng — in nguyên phiếu sàn, không tờ kèm; Rút gọn vẽ bảng gọn trong một tờ", async () => {
    const inside = await render(ChannelName.SHOPEE, sample("F"), { ...ON, layout: "inside" });
    const compact = await render(ChannelName.SHOPEE, sample("F"), { ...ON, layout: "compact" });
    expect(inside.result).toMatchObject({ applied: false, skipped: "empty", composed: null, extraSheets: 0 });
    expect(inside.pages).toBe(inside.sourcePages);
    expect(compact.result.layout).toBe("compact");
    expect(compact.result.composed!.overflow).toBe(false);
    expect(compact.pages).toBe(1);
  });

  it("Rút gọn không làm mất số tiền thu / người nhận / mã phân tuyến: mỗi thứ nằm trọn trong một mảnh giữ", () => {
    const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
    const inPiece = (x: number, y: number) =>
      spx.compact!.keep.some((k) => x >= k.from.left && x <= k.from.right && y >= k.from.bottom && y <= k.from.top);
    expect(inPiece(77.8, FAKE_SPX.codBaseline + 6), "số tiền thu").toBe(true);
    expect(inPiece(160, 333.8), "tên người nhận").toBe(true);
    expect(inPiece(120, 262), "mã phân tuyến").toBe(true);
    expect(inPiece(250, 215), "mã QR").toBe(true);
    expect(inPiece(200, 400), "mã vạch").toBe(true);
    // Ô người gửi (Từ) bị bỏ.
    expect(inPiece(60, 333.8), "người gửi").toBe(false);
  });

  it("khuôn chưa đo chỗ cho kiểu được chọn (TikTok không có đuôi riêng) → in theo Chuẩn, không hỏng lượt in", async () => {
    const { result } = await render(ChannelName.TIKTOK, sample("C"), { ...ON, layout: "tail" });
    expect(result.applied).toBe(true);
    expect(result.layout).toBe("inside");
  });
});

describe("renderOrderLabel — không bao giờ làm hỏng lượt in", () => {
  it("mẫu tắt: chép nguyên phiếu sàn, đủ mọi trang", async () => {
    const { result, pages, sourcePages } = await render(ChannelName.TIKTOK, sample("D"), DEFAULT_PRINT_TEMPLATE);
    expect(result).toEqual({ applied: false, extraSheets: 0, composed: null, footer: null, moldKey: null, layout: null, skipped: "off" });
    expect(sourcePages).toBe(2);
    expect(pages).toBe(2);
  });

  it("không được dùng khuôn mẫu (production): in nguyên phiếu sàn", async () => {
    const { result, pages, sourcePages } = await render(ChannelName.SHOPEE, sample("C"), ON, false);
    expect(result.applied).toBe(false);
    expect(pages).toBe(sourcePages);
  });

  it("mẫu bật nhưng đơn không có gì để in (tắt hết khối): in nguyên phiếu sàn", async () => {
    const nothing: PrintTemplate = {
      ...ON,
      pickTable: { ...ON.pickTable, on: false },
      itemCount: false,
      express: false,
      buyerNote: false,
      sellerNote: false,
    };
    const { result } = await render(ChannelName.SHOPEE, sample("C"), nothing);
    expect(result.applied).toBe(false);
  });

  it("vận đơn lệch cỡ trang so với khuôn: không vẽ", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([283, 425]);
    const out = await PDFDocument.create();
    const fonts = await embedPrintFonts(out);
    const r = await renderOrderLabel(out, fonts, {
      labelPdf: await doc.save(),
      platform: ChannelName.SHOPEE,
      facts: sample("C"),
      template: ON,
      allowSampleMolds: true,
    });
    expect(r.applied).toBe(false);
    expect(out.getPageCount()).toBe(1);
  });
});

describe("dòng nhắn của shop ở chân tem (footer)", () => {
  const MSG: PrintTemplate = { ...ON, shopMessage: "Quay video khi mở hàng để được hỗ trợ đổi trả nhé, cảm ơn bạn đã mua hàng của shop" };
  const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
  const real = LABEL_MOLDS.find((m) => m.key === "shopee-spx-express")!;

  it("chân tem SPX nằm DƯỚI nét kẻ chân tem, không chạm dòng Chỉ dẫn giao hàng; khuôn thật ĐÃ BẬT (10/12), cờ thử vẫn tắt được chân tem", () => {
    expect(spx.footer!.top).toBeLessThan(FAKE_SPX.footerRule);
    expect(spx.footer!.bottom).toBeGreaterThanOrEqual(FAKE_SPX.bottom);
    expect(real.footer).toEqual(spx.footer);
    expect(real.footerTrial).toBeUndefined();
    expect(moldPlacement(real, "inside").footer).toEqual(real.footer);
    // Kiểu mẫu còn cờ thử trên khuôn vẫn về inside → dòng nhắn vẫn ra chân tem.
    expect(moldPlacement({ ...real, trialLayouts: ["tail"] }, "tail").footer).toEqual(real.footer);
    // Khuôn còn cờ thử: đường in không dùng chân tem, chỉ script đo dùng.
    const trial: LabelMold = { ...real, footerTrial: true };
    expect(moldPlacement(trial, "inside").footer).toBeNull();
    expect(moldPlacement(trial, "inside", { allowTrial: true }).footer).toEqual(real.footer);
  });

  it("tem mẫu SPX: dòng nhắn in ở chân tem, ô hàng hóa của sàn KHÔNG bị viết gì; không có dòng nhắn / ghi chú thì in nguyên phiếu sàn", async () => {
    const withMsg = await render(ChannelName.SHOPEE, sample("C"), MSG);
    expect(withMsg.result.applied).toBe(true);
    expect(withMsg.result.footer).not.toBeNull();
    expect(withMsg.result.composed).toBeNull();
    expect(withMsg.pages).toBe(withMsg.sourcePages);
    const inFoot = withMsg.result.footer!.ops.filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
    expect(inFoot.join(" ")).toBe(MSG.shopMessage);
    const none = await render(ChannelName.SHOPEE, sample("C"), ON);
    expect(none.result.footer).toBeNull();
    expect(none.result).toMatchObject({ applied: false, skipped: "empty" });
    // Khuôn Shopee KHÔNG có chân tem (Giao Hàng Nhanh, Viettel Post…): mẫu Chuẩn không có chỗ nào để chèn → in nguyên
    // phiếu sàn, không tính là lỗi — kể cả khi đơn có ghi chú và shop có dòng nhắn.
    const labelPdf = await fakeLabel(ChannelName.SHOPEE, sample("O"));
    const out = await PDFDocument.create();
    const noFoot = await renderOrderLabel(out, await embedPrintFonts(out), {
      labelPdf,
      platform: ChannelName.SHOPEE,
      facts: sample("O"),
      template: MSG,
      carrier: "Giao Hàng Nhanh",
      allowSampleMolds: false,
    });
    expect(noFoot).toMatchObject({ applied: false, skipped: "no-footer", composed: null, footer: null, moldKey: null });
    expect(out.getPageCount()).toBe((await PDFDocument.load(labelPdf)).getPageCount());
  });

  it("đơn chỉ có dòng nhắn: chỉ phủ chân tem, ô hàng hóa của sàn còn nguyên", async () => {
    const only: PrintTemplate = {
      ...MSG,
      pickTable: { ...ON.pickTable, on: false },
      buyerNote: false,
      sellerNote: false,
      itemCount: false,
      express: false,
      printedAt: false,
    };
    const r = await render(ChannelName.SHOPEE, sample("C"), only);
    expect(r.result.applied).toBe(true);
    expect(r.result.composed).toBeNull();
    expect(r.result.footer).not.toBeNull();
  });

  it("GHI CHÚ của đơn in ở chân tem SPX (kiểu Chuẩn), ô hàng hóa không bị viết; dài quá thì dòng nhắn nhường chỗ rồi mới cắt; tem không có chân (TikTok) không đổi", async () => {
    const textsOf = (c: { ops: { op: string }[] } | null) => (c?.ops ?? []).filter((o) => o.op === "text").map((o) => (o as unknown as { text: string }).text).join(" ");
    const short = { ...sample("C"), buyerNote: "2 đen, 2 trắng, 1 đỏ", sellerNote: "Tặng kèm 1 móc khóa" };
    const r = await render(ChannelName.SHOPEE, short, ON);
    expect(r.result).toMatchObject({ applied: true, layout: "inside", extraSheets: 0 });
    expect(textsOf(r.result.footer)).toContain("2 đen, 2 trắng, 1 đỏ");
    expect(textsOf(r.result.footer)).toContain("Tặng kèm 1 móc khóa");
    expect(textsOf(r.result.composed)).not.toContain("Khách nhắn:");
    expect(textsOf(r.result.composed)).not.toContain("Shop ghi:");
    expect(r.result.footer!.frame.height).toBeCloseTo(spx.footer!.top - spx.footer!.bottom, 3);
    expect(r.result.footer!.truncatedNotes).toBe(false);
    // Shop tắt hai ô ghi chú → không in, chân tem để nguyên.
    const off = await render(ChannelName.SHOPEE, short, { ...ON, buyerNote: false, sellerNote: false });
    expect(off.result.footer).toBeNull();
    expect(r.result.composed).toBeNull();
    // MỘT ghi chú ngắn + dòng nhắn của shop: cả hai cùng ở chân tem (chân tem SPX cao 24,6 pt ≈ hai dòng chữ 7 pt).
    const bothFit = await render(ChannelName.SHOPEE, { ...short, buyerNote: null }, { ...ON, shopMessage: "Cảm ơn bạn" });
    expect(textsOf(bothFit.result.footer)).toContain("Tặng kèm 1 móc khóa");
    expect(textsOf(bothFit.result.footer)).toContain("Cảm ơn bạn");
    // HAI ghi chú + dòng nhắn: không đủ chỗ cho cả ba ở cỡ 7 pt → in hai ghi chú, đơn đó không in dòng nhắn.
    const three = await render(ChannelName.SHOPEE, short, { ...ON, shopMessage: "Cảm ơn bạn" });
    expect(textsOf(three.result.footer)).toContain("2 đen, 2 trắng, 1 đỏ");
    expect(textsOf(three.result.footer)).toContain("Tặng kèm 1 móc khóa");
    expect(textsOf(three.result.footer)).not.toContain("Cảm ơn bạn");
    // Ghi chú dài (đơn mẫu K): không còn lùi về ô hàng hóa — chân tem chỉ in ghi chú (dòng nhắn nhường chỗ), thừa thì cắt "…".
    const long = await render(ChannelName.SHOPEE, sample("K"), MSG);
    expect(long.result.composed).toBeNull();
    expect(long.result.extraSheets).toBe(0);
    expect(textsOf(long.result.footer)).toContain("Khách nhắn:");
    expect(textsOf(long.result.footer)).not.toContain("Quay video");
    // TikTok không có chân tem: ghi chú vẫn trong khung chính.
    const tiktok = await render(ChannelName.TIKTOK, short, ON);
    expect(tiktok.result.footer).toBeNull();
    expect(textsOf(tiktok.result.composed)).toContain("2 đen, 2 trắng, 1 đỏ");
  });

  it("xem trước dùng CÙNG luật chia với đường in: ghi chú ngắn ra chân tem", async () => {
    const view = await previewOps(ChannelName.SHOPEE, ON, "O");
    const foot = view!.footer!.label.ops.filter((o) => o.op === "text").map((o) => (o as { text: string }).text).join(" ");
    expect(foot).toContain("Giao giờ hành chính, gọi trước khi giao giúp em");
    expect(foot).toContain("Tặng kèm 1 móc khóa");
    expect(view!.label.ops.filter((o) => o.op === "text").some((o) => (o as { text: string }).text.startsWith("Khách nhắn"))).toBe(false);
  });

  it("tem không có chỗ ở chân (TikTok): dòng nhắn nằm trong khung chính, footer = null", async () => {
    const r = await render(ChannelName.TIKTOK, sample("C"), MSG);
    expect(r.result.footer).toBeNull();
    const inZone = r.result.composed!.ops.filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
    expect(inZone.some((t) => t.startsWith("Quay video"))).toBe(true);
  });
});

describe("tem TikTok: khung Hubsell kẻ thẳng mép khung tem (anh Trung 10/12 — bố cục gọn)", () => {
  it("Chuẩn: khung rộng đúng bằng khung tem, phần phiếu của sàn rộng hơn được phủ trắng trước; dòng nhắn là nét kẻ + chữ, không đóng hộp lồng", async () => {
    const mold = LABEL_MOLDS.find((m) => m.key === "sample-tiktok-packing-slip")!;
    const r = await render(ChannelName.TIKTOK, sample("C"), { ...ON, shopMessage: "Quay video khi mở hàng" });
    expect(r.result.applied).toBe(true);
    expect(r.result.composed!.frame.width).toBeCloseTo(mold.zone.right - mold.zone.left, 3);
    // Chỉ còn MỘT hình có viền (khung ngoài) — dòng nhắn không còn là hộp nằm trong khung.
    const stroked = r.result.composed!.ops.filter((o) => o.op === "rect" && (o as { stroke?: number }).stroke);
    expect(stroked).toHaveLength(1);
    // Phần phủ trắng trùm trọn bảng sản phẩm của sàn, dừng sát dưới nét kẻ đáy tem (không đụng tem).
    const wipe = mold.wipe![0];
    expect(wipe.left).toBeLessThan(mold.zone.left);
    expect(wipe.right).toBeGreaterThan(mold.zone.right);
    expect(wipe.top).toBeLessThan(mold.zone.top);
    expect(wipe.top).toBeGreaterThanOrEqual(FAKE_TIKTOK_TABLE_TOP);
  });

  it("ĐƯỜNG IN THẬT (không khuôn mẫu, không cờ thử): đơn J&T in theo khuôn tiktok-jt + mẫu khuyết shop chọn; hãng khác in Chuẩn theo khuôn chung", async () => {
    const facts = sample("K");
    const labelPdf = await fakeLabel(ChannelName.TIKTOK, facts);
    const print = async (carrier: string | null, layout: PrintTemplate["layout"]) => {
      const out = await PDFDocument.create();
      const fonts = await embedPrintFonts(out);
      return renderOrderLabel(out, fonts, {
        labelPdf,
        platform: ChannelName.TIKTOK,
        facts,
        template: { ...ON, layout, buyerNote: true, sellerNote: true, shopMessage: "Quay video khi mở hàng" },
        carrier,
        allowSampleMolds: false,
      });
    };
    const jt2 = await print("Next-day delivery · J&T Express", "trim2");
    expect(jt2).toMatchObject({ applied: true, moldKey: "tiktok-jt", layout: "trim2" });
    expect(jt2.footer!.frame.notch).toEqual({ width: 47.4, height: 52.5 });
    expect(jt2.composed!.frame).toMatchObject({ width: 266, height: 92 });
    const jt1 = await print("Standard shipping · J&T Express", "trim1");
    expect(jt1).toMatchObject({ applied: true, moldKey: "tiktok-jt", layout: "trim1" });
    expect(jt1.footer!.frame.notch).toBeUndefined();
    const jt0 = await print("Bulky shipping · J&T Express", "inside");
    expect(jt0).toMatchObject({ applied: true, moldKey: "tiktok-jt", layout: "inside" });
    expect(jt0.footer).toBeNull();
    expect(jt0.composed!.frame.width).toBeCloseTo(266, 3);
    // Hãng khác / chưa rõ hãng: khuôn chung, shop chọn mẫu khuyết thì vẫn in theo Chuẩn (khung rộng cũ).
    for (const carrier of ["Standard shipping · GHN", null]) {
      const other = await print(carrier, "trim2");
      expect(other).toMatchObject({ applied: true, moldKey: "tiktok-packing-slip", layout: "inside" });
      expect(other.footer).toBeNull();
      expect(other.composed!.frame.width).toBeCloseTo(288, 3);
    }
  });

  it("xem trước: phần phủ trắng của khuôn đi kèm cả khi in kiểu Chuẩn; mẫu khuyết 2 trả khung ghi chú hình chữ L", async () => {
    const inside = (await previewOps(ChannelName.TIKTOK, { ...ON, layout: "inside" }, "C"))!;
    expect(inside.cover).toHaveLength(1);
    expect(inside.zone.width).toBeCloseTo(266, 1);
    const t2 = (await previewOps(ChannelName.TIKTOK, { ...ON, layout: "trim2", buyerNote: true, sellerNote: true }, "K"))!;
    expect(t2.cover).toHaveLength(2);
    expect(t2.footer!.label.frame.notch).toEqual({ width: 47.4, height: 52.5 });
    // Khung ghi chú và khung bảng chung một nét kẻ, cùng hai mép dọc.
    expect(t2.footer!.zone.left).toBe(t2.zone.left);
    expect(t2.footer!.zone.width).toBe(t2.zone.width);
    expect(t2.footer!.zone.top + t2.footer!.zone.height).toBeCloseTo(t2.zone.top, 3);
  });
});

describe("mẫu khuyết (trim1 / trim2) — mới có trên khuôn mẫu", () => {
  const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
  const tiktok = LABEL_MOLDS.find((m) => m.key === "sample-tiktok-packing-slip")!;
  const textsOf = (c: { ops: { op: string }[] } | null) => (c?.ops ?? []).filter((o) => o.op === "text").map((o) => (o as unknown as { text: string }).text);
  const NOTES: PrintTemplate = { ...ON, buyerNote: true, sellerNote: true, shopMessage: "Quay video khi mở hàng" };

  it("số đo: khung ghi chú nằm trong phần bị xóa, không lấn ô hàng hóa; khuyết 2 rộng hơn khuyết 1; mảnh tiền thu đặt trong phần bị xóa", () => {
    // Kèm khuôn THẬT của SPX Instant (hỏa tốc, 20/12) — tem mẫu không có bố cục này nên số đo được soát ở đây.
    for (const mold of [spx, tiktok, LABEL_MOLDS.find((m) => m.key === "shopee-spx-instant")!]) {
      const h = (r: { top: number; bottom: number }) => r.top - r.bottom;
      for (const trim of [mold.trims!.trim1!, mold.trims!.trim2!]) {
        // Khung ghi chú nằm trọn trong phần bị xóa (các ô xóa không chồng nhau → cộng diện tích giao).
        // Khuôn có `wipe` (TikTok): phần phủ trắng của khuôn cũng tính; khung khuyết góc thì trừ góc khuyết.
        const n = trim.notes;
        const covered = [...trim.cover, ...(mold.wipe ?? [])].reduce((sum, c) => {
          const w = Math.min(n.right, c.right) - Math.max(n.left, c.left);
          const hh = Math.min(n.top, c.top) - Math.max(n.bottom, c.bottom);
          return sum + (w > 0 && hh > 0 ? w * hh : 0);
        }, 0);
        const whole = (n.right - n.left) * (n.top - n.bottom) - (trim.notch ? trim.notch.width * trim.notch.height : 0);
        // TikTok: viền khung ghi chú vẽ TRÙNG nét kẻ của tem → khung rộng hơn phần xóa nửa nét mỗi cạnh (< 3 % diện tích).
        if (mold.wipe) expect(covered / whole).toBeGreaterThan(0.97);
        else expect(covered).toBeCloseTo(whole, 1);
        expect(covered).toBeLessThanOrEqual(whole + 0.01);
        // Không chồng lên ô hàng hóa (hai ô tách nhau theo chiều dọc) — mẫu khuyết thu khung chính thì so với khung đã thu.
        const zone = trim.zone ?? mold.zone;
        expect(trim.notes.top <= zone.bottom || trim.notes.bottom >= zone.top).toBe(true);
        for (const k of trim.keep) {
          const top = k.to.bottom + h(k.from) * (k.scale ?? 1);
          expect(trim.cover.some((c) => k.to.bottom >= c.bottom && top <= c.top)).toBe(true);
          // Mảnh đặt lại không đè lên khung ghi chú.
          expect(k.to.bottom).toBeGreaterThanOrEqual(trim.notes.top);
        }
      }
      const area = (r: { left: number; right: number; top: number; bottom: number }) => (r.right - r.left) * h(r);
      expect(area(mold.trims!.trim2!.notes)).toBeGreaterThan(area(mold.trims!.trim1!.notes));
    }
  });

  it("tem mẫu SPX: mảnh tiền thu lấy TRỌN nhãn + số tiền, không cắt ngang mẩu chữ nào", async () => {
    const geo = await readLabelGeometry(await fakeLabel(ChannelName.SHOPEE, sample("C")));
    const rep = pieceReport(geo.pages[0], spx.trims!.trim1!.keep);
    expect(rep.pieces.map((p) => p.whole)).toEqual([1, 1]);
    expect(rep.pieces.flatMap((p) => p.cut)).toEqual([]);
  });

  it("SPX khuyết 1: ghi chú + dòng nhắn vào khung ghi chú, ô hàng hóa chỉ còn bảng; không tờ kèm", async () => {
    const r = await render(ChannelName.SHOPEE, sample("K"), { ...NOTES, layout: "trim1" });
    expect(r.result.applied).toBe(true);
    expect(r.result.layout).toBe("trim1");
    expect(r.pages).toBe(r.sourcePages);
    const side = textsOf(r.result.footer).join(" ");
    expect(side).toContain("Khách nhắn:");
    expect(side).toContain("Shop ghi:");
    expect(side).toContain("Quay video");
    const main = textsOf(r.result.composed).join(" ");
    expect(main).not.toContain("Khách nhắn:");
    expect(main).not.toContain("Quay video");
    expect(r.result.footer!.frame).toEqual({ width: spx.trims!.trim1!.notes.right - spx.trims!.trim1!.notes.left, height: spx.trims!.trim1!.notes.top - spx.trims!.trim1!.notes.bottom });
  });

  it("đơn KHÔNG có ghi chú / dòng nhắn: không khuyết — bảng vẽ trong khung chính của khuôn (mẫu khuyết không thuộc luật 'Chuẩn giữ nguyên ô hàng hóa')", async () => {
    const trimmed = await render(ChannelName.SHOPEE, sample("C"), { ...ON, layout: "trim2" });
    expect(trimmed.result.footer).toBeNull();
    expect(trimmed.result.applied).toBe(true);
    expect(trimmed.result.composed!.frame).toEqual({ width: spx.zone.right - spx.zone.left, height: spx.zone.top - spx.zone.bottom });
    expect(trimmed.result.composed!.table?.rows).toBe(sample("C").lines.length);
    // Cùng đơn, mẫu Chuẩn: không vẽ gì.
    const plain = await render(ChannelName.SHOPEE, sample("C"), { ...ON, layout: "inside" });
    expect(plain.result).toMatchObject({ applied: false, skipped: "empty", composed: null });
  });

  it("TikTok: khung ghi chú chỉ nhận ghi chú, dòng nhắn của shop vẫn ở đáy phiếu đóng gói; đơn chỉ có dòng nhắn thì không khuyết", async () => {
    const r = await render(ChannelName.TIKTOK, sample("K"), { ...NOTES, layout: "trim1" });
    expect(textsOf(r.result.footer).join(" ")).toContain("Khách nhắn:");
    expect(textsOf(r.result.footer).join(" ")).not.toContain("Quay video");
    expect(textsOf(r.result.composed).join(" ")).toContain("Quay video");
    const onlyMsg = await render(ChannelName.TIKTOK, sample("C"), { ...NOTES, layout: "trim1" });
    expect(onlyMsg.result.footer).toBeNull();
  });
});

// Khách báo 20/12/2026: shop dùng mẫu "Thêm ô ghi chú" thì đơn HỎA TỐC và đơn của hãng khác in nguyên phiếu sàn. Gốc: ô
// ghi chú riêng mới đo trên tem SPX Express, hãng khác rơi về "Chuẩn" rồi dính luật Chuẩn-chỉ-chèn-chân-tem. Điều phải giữ:
//   · shop chọn mẫu CÓ BẢNG SẢN PHẨM (hai mẫu ô ghi chú, Rút gọn) → hãng nào đã có khuôn cũng in bảng vào ô hàng hóa;
//   · mẫu Chuẩn / Chèn đuôi phiếu vẫn giữ nguyên ô hàng hóa của sàn (anh Trung chốt 10/12) — không đổi;
//   · SPX Instant (hỏa tốc) có khuôn riêng: ô hàng hóa, chân tem, hai mẫu ô ghi chú.
describe("mẫu có bảng sản phẩm trên tem của hãng chưa có ô ghi chú riêng + khuôn SPX Instant (ĐƯỜNG IN THẬT, không khuôn mẫu)", () => {
  const textsOf = (c: { ops: { op: string }[] } | null) => (c?.ops ?? []).filter((o) => o.op === "text").map((o) => (o as unknown as { text: string }).text);
  // Tem mẫu Shopee cùng khổ với tem thật (lệch 0,5 pt) → khuôn thật của hãng khớp. Đơn "SPX Instant" có tem mẫu vẽ theo
  // ĐÚNG số đo tem hỏa tốc thật; hãng khác dùng tem mẫu SPX Express (bố cục bên trong khác tem thật của hãng — chỉ soát ĐƯỜNG ĐI).
  const labelOf = (carrier: string, facts: OrderFacts) =>
    buildFakeLabelPdf({
      platform: ChannelName.SHOPEE,
      shopName: "Shop Mẫu",
      orderCode: facts.orderCode,
      trackingCode: facts.trackingCode ?? "MAU",
      carrierName: carrier,
      items: facts.lines.map((l) => ({ name: l.name, variant: l.variant, sku: l.sku ?? "", quantity: l.quantity })),
    });
  async function real(carrier: string, facts: OrderFacts, template: PrintTemplate) {
    const labelPdf = await labelOf(carrier, facts);
    const out = await PDFDocument.create();
    const fonts = await embedPrintFonts(out);
    const r = await renderOrderLabel(out, fonts, { labelPdf, platform: ChannelName.SHOPEE, facts, template, carrier, allowSampleMolds: false });
    return { ...r, fonts };
  }

  it("Giao Hàng Nhanh / GHN Cồng Kềnh / Viettel Post / Điểm nhận hàng: mẫu ô ghi chú + Rút gọn in BẢNG vào ô hàng hóa của khuôn; Chuẩn + Chèn đuôi phiếu không đụng ô hàng hóa", async () => {
    for (const [carrier, key] of [
      ["Giao Hàng Nhanh", "shopee-ghn"],
      ["GHN - Hàng Cồng Kềnh", "shopee-ghn-bulky"],
      ["Viettel Post", "shopee-viettel-post"],
      ["Điểm nhận hàng", "shopee-pickup-point"],
    ] as const) {
      const mold = LABEL_MOLDS.find((m) => m.key === key)!;
      for (const layout of ["trim1", "trim2", "compact"] as const) {
        const r = await real(carrier, sample("C"), { ...ON, layout });
        expect(r, `${carrier} ${layout}`).toMatchObject({ applied: true, moldKey: key, layout: "inside", extraSheets: 0, skipped: null });
        // Bảng nằm trong khung ô hàng hóa của khuôn, đủ ba dòng hàng của đơn mẫu.
        expect(r.composed!.frame).toEqual({ width: mold.zone.right - mold.zone.left, height: mold.zone.top - mold.zone.bottom });
        expect(r.composed!.table).toMatchObject({ rows: 3 });
        expectInside(r.composed!, pdfMeasurer(r.fonts));
      }
      // Chuẩn / Chèn đuôi phiếu: đơn không có ghi chú, shop không đặt dòng nhắn → in nguyên phiếu sàn (không tính lỗi).
      for (const layout of ["inside", "tail"] as const) {
        const r = await real(carrier, sample("C"), { ...ON, layout });
        expect(r.applied, `${carrier} ${layout}`).toBe(false);
        expect(["no-footer", "empty"]).toContain(r.skipped);
      }
    }
  });

  it("hãng không có chân tem (Giao Hàng Nhanh) + mẫu ô ghi chú: ghi chú của đơn và dòng nhắn nằm CÙNG ô hàng hóa với bảng; hãng có chân tem (Điểm nhận hàng): ghi chú ra chân tem", async () => {
    const NOTES: PrintTemplate = { ...ON, layout: "trim1", shopMessage: "Quay video khi mở hàng" };
    const ghn = await real("Giao Hàng Nhanh", sample("O"), NOTES);
    expect(ghn).toMatchObject({ applied: true, footer: null });
    expect(textsOf(ghn.composed).join(" ")).toContain("Quay video");
    expect(ghn.composed!.table).not.toBeNull();
    const pickup = await real("Điểm nhận hàng", sample("O"), NOTES);
    expect(pickup.applied).toBe(true);
    expect(pickup.footer).not.toBeNull();
    expect(pickup.composed!.table).not.toBeNull();
  });

  it("SPX Instant: Chuẩn chỉ chèn ghi chú ở chân tem (góc dưới-trái); mẫu ô ghi chú có khung ghi chú riêng + bảng trong ô hàng hóa; đơn không ghi chú thì không khuyết", async () => {
    const mold = LABEL_MOLDS.find((m) => m.key === "shopee-spx-instant")!;
    expect(mold.trial).toBeUndefined();
    const w = (r: { left: number; right: number }) => r.right - r.left;
    const h = (r: { bottom: number; top: number }) => r.top - r.bottom;
    // Chân tem nằm TRÁI ô chữ ký (x 141,8), DƯỚI số tiền thu (chân chữ 67,4), TRÊN dòng chỉ dẫn giao hàng (đỉnh ~18,1).
    expect(mold.footer!.right).toBeLessThan(141.8);
    expect(mold.footer!.top).toBeLessThan(64);
    expect(mold.footer!.bottom).toBeGreaterThan(18.1);
    // Khung bảng: trong cột trái của ô hàng hóa (x 3,7 … 211), trên dòng lưu ý của sàn (đỉnh ~121,8), dưới nét kẻ 256,3.
    expect(mold.zone.left).toBeGreaterThan(3.7);
    expect(mold.zone.right).toBeLessThan(211);
    expect(mold.zone.bottom).toBeGreaterThan(121.8);
    expect(mold.zone.top).toBeLessThan(256.3);
    // Khuyết 2 xóa tới ĐÚNG đáy khung bảng — không để hở dải nào giữa bảng và hàng tiền thu.
    expect(mold.trims!.trim2!.cover[0].top).toBe(mold.zone.bottom);

    const inside = await real("SPX Instant", sample("O"), ON);
    expect(inside).toMatchObject({ applied: true, moldKey: "shopee-spx-instant", layout: "inside", composed: null });
    expect(inside.footer!.frame).toEqual({ width: w(mold.footer!), height: h(mold.footer!) });
    expect(inside.footer!.truncatedNotes).toBe(false);
    expect((await real("SPX Instant", sample("C"), ON)).skipped).toBe("empty");

    for (const key of ["trim1", "trim2"] as const) {
      const noted = await real("SPX Instant", sample("K"), { ...ON, layout: key });
      expect(noted).toMatchObject({ applied: true, layout: key });
      expect(noted.footer!.frame).toMatchObject({ width: w(mold.trims![key]!.notes), height: h(mold.trims![key]!.notes) });
      expect(noted.composed!.table).not.toBeNull();
      const plain = await real("SPX Instant", sample("C"), { ...ON, layout: key });
      expect(plain).toMatchObject({ applied: true, layout: key, footer: null });
      expect(plain.composed!.frame).toEqual({ width: w(mold.zone), height: h(mold.zone) });
    }
    // Rút gọn chưa đo trên tem hỏa tốc → bảng vào ô hàng hóa, ghi chú ở chân tem.
    const compact = await real("SPX Instant", sample("O"), { ...ON, layout: "compact" });
    expect(compact).toMatchObject({ applied: true, layout: "inside" });
    expect(compact.composed!.table).not.toBeNull();
    expect(compact.footer).not.toBeNull();
    // Dịch vụ "Hỏa Tốc - Ưu Tiên": tem trùng tem SPX Instant (đo 20/12) → chung khuôn.
    expect((await real("SPX Instant - Hỏa Tốc - Ưu Tiên", sample("O"), ON)).moldKey).toBe("shopee-spx-instant");
  });

  it("SPX Instant trên tem mẫu vẽ theo SỐ ĐO THẬT: chân tem không phủ chữ nào của tem, khung bảng phủ trọn danh sách hàng của sàn mà không chạm dòng lưu ý / mã QR, mảnh tiền thu lấy trọn nhãn + số tiền", async () => {
    const mold = LABEL_MOLDS.find((m) => m.key === "shopee-spx-instant")!;
    // Đơn 20 dòng: danh sách của sàn dài hết cỡ (17 dòng in được) — ca khung bảng dễ để lọt dòng hàng nhất.
    for (const key of ["C", "E"]) {
      const geo = await readLabelGeometry(await labelOf("SPX Instant", sample(key)));
      const page = geo.pages[0];
      // Chân tem: không mẩu chữ nào của tem nằm trong hay vắt qua khung; không mã vạch / QR.
      const foot = pieceReport(page, [{ from: mold.footer! }]);
      expect(foot.pieces[0], key).toMatchObject({ whole: 0, cut: [] });
      expect(foot.codes.whole + foot.codes.cut.length).toBe(0);
      // Khung bảng: mọi mẩu chữ trong cột trái của ô hàng hóa, phía trên dòng lưu ý, nằm TRỌN trong khung (bị phủ hẳn);
      // ba dòng lưu ý của sàn (đường chân chữ ≤ 115,3) không bị khung chạm tới; mã QR nằm ngoài khung.
      const zone = pieceReport(page, [{ from: mold.zone }]);
      expect(zone.pieces[0].cut, key).toEqual([]);
      expect(zone.pieces[0].whole).toBeGreaterThanOrEqual(key === "E" ? 17 : 3);
      expect(zone.codes.whole + zone.codes.cut.length).toBe(0);
      const notice = page.lines.filter((l) => l.y > 100 && l.y < 116 && l.x < 100);
      expect(notice.length).toBe(3);
      for (const l of notice) expect(l.y + l.height * 0.95).toBeLessThan(mold.zone.bottom);
      // Hai mảnh tiền thu của mẫu khuyết: mỗi mảnh đúng MỘT mẩu chữ (nhãn / số tiền), không cắt ngang mẩu nào.
      for (const trim of [mold.trims!.trim1!, mold.trims!.trim2!]) {
        const rep = pieceReport(page, trim.keep);
        expect(rep.pieces.map((p) => p.whole)).toEqual([1, 1]);
        expect(rep.pieces.flatMap((p) => p.cut)).toEqual([]);
      }
    }
  });
});
