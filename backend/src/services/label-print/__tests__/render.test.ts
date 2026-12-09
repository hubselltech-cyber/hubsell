import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { LABEL_MOLDS, type LabelMold } from "../../../config/label-molds";
import {
  buildFakeLabelPdf,
  FAKE_CONTENT_BOX_HEIGHT,
  FAKE_CONTENT_BOX_TOP,
  FAKE_TIKTOK_TABLE_TOP,
} from "../../fulfillment/fake-label-pdf";
import { moldFitsCarrier, platformHasMold, realMoldCarriers, resolveMold } from "../molds/resolve";
import type { OrderFacts } from "../order-facts";
import { embedPrintFonts, pdfMeasurer } from "../paint-pdf";
import { renderOrderLabel } from "../render";
import { PRINT_SAMPLES } from "../samples";
import { DEFAULT_PRINT_TEMPLATE, type PrintTemplate } from "../template/schema";
import { expectInside } from "./helpers";

const A6 = { width: 297.64, height: 419.53 };
const ON: PrintTemplate = { ...DEFAULT_PRINT_TEMPLATE, enabled: true };
const FULL: PrintTemplate = {
  ...ON,
  pickTable: { on: true, sku: true, variant: true, name: true, location: true },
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
  const saved = await PDFDocument.load(await out.save());
  return { result, pages: saved.getPageCount(), sourcePages, fonts };
}

const sample = (key: string) => PRINT_SAMPLES.find((s) => s.key === key)!.facts;

describe("khuôn tem mẫu khớp tem mẫu", () => {
  it("vùng TikTok = bảng sản phẩm của tem mẫu; vùng Shopee / Lazada = ô Nội dung hàng", () => {
    const tiktok = LABEL_MOLDS.find((m) => m.key === "sample-tiktok-packing-slip")!;
    expect(tiktok.zone.top).toBe(FAKE_TIKTOK_TABLE_TOP);
    for (const key of ["sample-shopee-content-box", "sample-lazada-content-box"]) {
      const mold = LABEL_MOLDS.find((m) => m.key === key)!;
      expect(mold.zone.top).toBeCloseTo(FAKE_CONTENT_BOX_TOP, 2);
      expect(mold.zone.top - mold.zone.bottom).toBeCloseTo(FAKE_CONTENT_BOX_HEIGHT, 2);
    }
  });

  it("production (không dùng khuôn mẫu): TikTok mọi hãng, Shopee chỉ hãng đã đo, Lazada chưa có khuôn", () => {
    const real = { allowSample: false };
    const TIKTOK_PAGE = { width: 298, height: 420 };
    const SHOPEE_PAGE = { width: 297.1, height: 419 };
    expect(platformHasMold(ChannelName.TIKTOK, real)).toBe(true);
    expect(platformHasMold(ChannelName.SHOPEE, real)).toBe(true);
    expect(platformHasMold(ChannelName.LAZADA, real)).toBe(false);
    expect(resolveMold(ChannelName.TIKTOK, TIKTOK_PAGE, { ...real, carrier: "Standard shipping · J&T Express" })?.key).toBe("tiktok-packing-slip");
    expect(resolveMold(ChannelName.TIKTOK, TIKTOK_PAGE, { ...real, carrier: null })?.key).toBe("tiktok-packing-slip");
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "SPX Express" })?.key).toBe("shopee-spx-express");
    expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier: "Giao Hàng Nhanh" })?.key).toBe("shopee-ghn");
    for (const carrier of ["SPX Express - Trong Ngày", "SPX Instant", "GHN - Hàng Cồng Kềnh", "Viettel Post", "VTP - Hàng Cồng Kềnh", null]) {
      expect(resolveMold(ChannelName.SHOPEE, SHOPEE_PAGE, { ...real, carrier })).toBeNull();
    }
    expect(resolveMold(ChannelName.LAZADA, A6, { ...real, carrier: "J&T VN" })).toBeNull();
    // Khổ trang lạ (A5, tem 100 × 150 xoay ngang…) → không vẽ.
    expect(resolveMold(ChannelName.TIKTOK, { width: 420, height: 595 }, real)).toBeNull();
    expect(realMoldCarriers(ChannelName.SHOPEE)).toEqual(["SPX Express", "Giao Hàng Nhanh"]);
    expect(realMoldCarriers(ChannelName.TIKTOK)).toBeNull();
    expect(realMoldCarriers(ChannelName.LAZADA)).toBeNull();
    // Máy dev / xem trước (cho dùng khuôn mẫu) vẫn gặp khuôn mẫu trước.
    for (const p of PLATFORMS) expect(resolveMold(p, A6, { allowSample: true })?.sampleOnly).toBe(true);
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
    expect(resolveMold(ChannelName.SHOPEE, A6, { allowSample: true })?.key).toBe("sample-shopee-content-box");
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

  it("ca thường gặp (1, 3, 8 dòng) gọn trong MỘT tờ ở cả ba sàn; 45 dòng thì có tờ kèm", async () => {
    for (const platform of PLATFORMS) {
      for (const key of ["A", "B", "C", "D", "G", "H", "I", "K", "L", "M", "N"]) {
        const { result } = await render(platform, sample(key), ON);
        expect(result.extraSheets, `${platform} ca ${key}`).toBe(0);
      }
      const big = await render(platform, sample("F"), ON);
      expect(big.result.composed!.overflow).toBe(true);
      expect(big.result.extraSheets).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("renderOrderLabel — không bao giờ làm hỏng lượt in", () => {
  it("mẫu tắt: chép nguyên phiếu sàn, đủ mọi trang", async () => {
    const { result, pages, sourcePages } = await render(ChannelName.TIKTOK, sample("D"), DEFAULT_PRINT_TEMPLATE);
    expect(result).toEqual({ applied: false, extraSheets: 0, composed: null, moldKey: null, skipped: "off" });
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
      reprint: false,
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
