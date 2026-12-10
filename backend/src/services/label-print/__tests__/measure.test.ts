import { ChannelName } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { LABEL_MOLDS } from "../../../config/label-molds";
import { buildFakeLabelPdf, FAKE_SPX, FAKE_TIKTOK, type FakeLabelInput } from "../../fulfillment/fake-label-pdf";
import {
  GOODS_ANCHORS,
  anchorKey,
  boxAround,
  codeBoxes,
  concat,
  diffGeometry,
  emptyBands,
  gapBetween,
  horizontalRules,
  inkBlocks,
  lowestInk,
  measureGoodsZone,
  pieceReport,
  readLabelGeometry,
  type PageGeometry,
} from "../molds/measure";

// Bộ đo hình dạng tem (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.16) — phép thử chính: ĐO TEM
// MẪU PHẢI RA ĐÚNG KHUÔN TEM MẪU đang ghi tay ở config/label-molds.ts. Đo sai ở đây thì số đo
// trên phiếu thật (bước 8) cũng sai.

const items = (n: number): FakeLabelInput["items"] =>
  Array.from({ length: n }, (_, i) => ({ name: `Áo thun cổ tròn mẫu ${i + 1}`, variant: "Đen, L", sku: `AT${i + 1}`, quantity: i + 1 }));

const label = (platform: ChannelName, n: number, variant?: FakeLabelInput["variant"]) =>
  buildFakeLabelPdf({
    platform,
    shopName: "Shop thử",
    orderCode: "2612090001",
    trackingCode: "SPXVN0123456789",
    carrierName: "SPX Express",
    items: items(n),
    variant,
  });

const mold = (key: string) => LABEL_MOLDS.find((m) => m.key === key)!;

describe("đo tem mẫu ra đúng khuôn tem mẫu", () => {
  it("tem Shopee mẫu vẽ theo số đo tem SPX thật: ô Nội dung hàng giữa hai nét kẻ, khuôn mẫu = khuôn thật", async () => {
    const page = (await readLabelGeometry(await label(ChannelName.SHOPEE, 3))).pages[0];
    const zone = measureGoodsZone("SHOPEE", page)!;
    expect(zone.how).toBe("box");
    expect(zone.top).toBeCloseTo(FAKE_SPX.goodsTop, 0);
    expect(zone.bottom).toBeCloseTo(FAKE_SPX.goodsBottom, 0);
    expect(zone.left).toBeCloseTo(FAKE_SPX.left, 0);
    expect(zone.right).toBeCloseTo(FAKE_SPX.right, 0);
    // Khung của khuôn mẫu = khung của khuôn thật SPX Express → tờ xem trước ra đúng cỡ khách sẽ in.
    const sampleMold = mold("sample-shopee-spx");
    expect(sampleMold.zone).toEqual(mold("shopee-spx-express").zone);
    // Khung chỉ lấy cột trái của ô: trong hai nét kẻ, bên trái mã QR, phía trên dòng lưu ý của sàn.
    expect(sampleMold.zone.top).toBeLessThan(FAKE_SPX.goodsTop);
    expect(sampleMold.zone.right).toBeLessThan(FAKE_SPX.qr.left);
    expect(sampleMold.zone.bottom).toBeGreaterThan(FAKE_SPX.noteTop);
  });

  it.each([[ChannelName.LAZADA, "sample-lazada-content-box"]] as const)("ô Nội dung hàng của tem %s", async (platform, key) => {
    const geo = await readLabelGeometry(await label(platform, 3));
    const page = geo.pages[0];
    const zone = measureGoodsZone(platform, page)!;
    const want = mold(key);
    expect(geo.pageCount).toBe(1);
    expect(page.width).toBeCloseTo(want.page.width, 1);
    expect(page.height).toBeCloseTo(want.page.height, 1);
    expect(zone.how).toBe("box");
    expect(zone.left).toBeCloseTo(want.zone.left, 0);
    expect(zone.right).toBeCloseTo(want.zone.right, 0);
    expect(zone.top).toBeCloseTo(want.zone.top, 0);
    expect(zone.bottom).toBeCloseTo(want.zone.bottom, 0);
  });

  it("bảng sản phẩm của tem TikTok: đỉnh bảng cố định, đơn 6 món tràn sang trang 2", async () => {
    const want = mold("sample-tiktok-packing-slip");
    for (const n of [1, 6]) {
      const geo = await readLabelGeometry(await label(ChannelName.TIKTOK, n));
      const zone = measureGoodsZone("TIKTOK", geo.pages[0])!;
      expect(zone.how).toBe("box");
      // Khung Hubsell kẻ thẳng mép với khung tem (hẹp hơn bảng của sàn) → bảng của sàn phải nằm TRỌN trong phần
      // phủ trắng `wipe` của khuôn; đỉnh bảng cố định, đáy thay đổi theo số dòng.
      const wipe = want.wipe![0];
      expect(zone.top).toBeCloseTo(132, 0);
      expect(zone.top).toBeLessThanOrEqual(wipe.top);
      expect(zone.left).toBeGreaterThanOrEqual(wipe.left);
      expect(zone.right).toBeLessThanOrEqual(wipe.right);
      expect(zone.bottom).toBeGreaterThanOrEqual(wipe.bottom);
      // Khung Hubsell: hai mép dọc + đỉnh trùng khung tem.
      expect(want.zone).toMatchObject({ left: FAKE_TIKTOK.left, right: FAKE_TIKTOK.right, top: FAKE_TIKTOK.bottom });
      expect(geo.pageCount).toBe(n === 6 ? 2 : 1);
    }
  });

  it("mã vạch của tem mẫu nằm ngoài vùng hàng hóa, cách hơn 5 mm", async () => {
    const page = (await readLabelGeometry(await label(ChannelName.SHOPEE, 3))).pages[0];
    const zone = measureGoodsZone("SHOPEE", page)!;
    const codes = codeBoxes(page);
    expect(codes).toHaveLength(1);
    expect(codes[0].right - codes[0].left).toBeGreaterThan(page.width * 0.4);
    expect(gapBetween(zone, codes[0])).toBeGreaterThan((5 * 72) / 25.4);
  });
});

describe("so hai loại phiếu của cùng một kiện", () => {
  it("tem TikTok trần: không còn bảng sản phẩm, nửa dưới là giấy trống tới đáy", async () => {
    const base = await readLabelGeometry(await label(ChannelName.TIKTOK, 6));
    const bare = await readLabelGeometry(await label(ChannelName.TIKTOK, 6, "bare"));
    expect(bare.pageCount).toBe(1);
    expect(measureGoodsZone("TIKTOK", bare.pages[0])).toBeNull();
    const band = emptyBands(bare.pages[0])[0];
    expect(band.bottom).toBe(0);
    // Tem của sàn kết thúc ở nét kẻ 135,7 (số đo tem thật) → dải trống cao gần bằng chừng đó.
    expect(band.top - band.bottom).toBeGreaterThan(120);
    expect(Math.abs(band.top - lowestInk(bare.pages[0])!)).toBeLessThanOrEqual(1);
    // Tem có bảng thì không còn dải trống nào chạm đáy trang.
    expect(emptyBands(base.pages[0]).some((b) => b.bottom === 0)).toBe(false);
    // Phần tem phía trên giữ nguyên chỗ: không dòng nào của tem trần là dòng mới.
    const diff = diffGeometry(base, bare);
    expect(diff.added).toHaveLength(0);
    expect(diff.kept).toBeGreaterThan(5);
    expect(diff.gone.length).toBeGreaterThan(0);
  });

  it("tem Lazada kèm danh sách món: trang tem giữ nguyên, danh sách nằm riêng ở trang 2", async () => {
    const base = await readLabelGeometry(await label(ChannelName.LAZADA, 3));
    const withList = await readLabelGeometry(await label(ChannelName.LAZADA, 3, "item-list"));
    expect(withList.pageCount).toBe(2);
    const diff = diffGeometry(base, withList);
    expect(diff.gone).toHaveLength(0);
    expect(diff.added.length).toBe(4);
    expect(diff.added.every((a) => a.page === 2)).toBe(true);
  });
});

describe("phân tích thuần", () => {
  const page = (over: Partial<PageGeometry>): PageGeometry => ({ width: 300, height: 400, rotate: 0, textItems: 0, lines: [], marks: [], ...over });
  const stroke = (left: number, bottom: number, right: number, top: number) => ({ left, bottom, right, top, kind: "stroke" as const, white: false });

  it("concat: dịch rồi phóng", () => {
    expect(concat([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 10, 5])).toEqual([2, 0, 0, 2, 20, 10]);
  });

  it("ô vẽ bằng bốn nét rời vẫn đo được nhờ nét ngang trên và dưới dòng mốc", () => {
    const p = page({
      lines: [{ text: "Nội dung hàng", x: 14, right: 80, y: 250, height: 7 }],
      marks: [stroke(10, 260, 290, 260), stroke(10, 180, 290, 180), stroke(10, 180, 10, 260), stroke(10, 100, 60, 100)],
    });
    expect(horizontalRules(p).map((r) => r.y)).toEqual([260, 180]);
    expect(boxAround(p, p.lines[0])).toEqual({ left: 10, right: 290, top: 260, bottom: 180 });
    const zone = measureGoodsZone("SHOPEE", p)!;
    expect([zone.top, zone.bottom, zone.how]).toEqual([260, 180, "box"]);
  });

  it("không có nét kẻ quanh dòng mốc → báo là ước lượng, không bịa khung", () => {
    const p = page({ lines: [{ text: "Tổng 3 mặt hàng", x: 20, right: 90, y: 120, height: 7 }] });
    expect(measureGoodsZone("TIKTOK", p)!.how).toBe("guess");
    expect(measureGoodsZone("SHOPEE", p)).toBeNull();
  });

  it("dải trống: ô tô trắng không tính là mực, ruột ô có viền vẫn là giấy trống", () => {
    const p = page({
      lines: [{ text: "a", x: 10, right: 20, y: 380, height: 8 }],
      marks: [stroke(10, 100, 290, 300), { left: 0, bottom: 0, right: 300, top: 400, kind: "fill", white: true }],
    });
    const bands = emptyBands(p);
    expect(bands[0]).toEqual({ bottom: 100.5, top: 299.5 });
    expect(bands[1]).toEqual({ bottom: 0, top: 99.5 });
    expect(lowestInk(p)).toBe(100);
  });

  it("dòng mốc của tem thật: chữ có dấu bị tách rời vẫn khớp, tiêu đề bảng TikTok tiếng Anh", () => {
    // Đo 10/12: lớp chữ của tem Shopee đọc ra từng mảnh rời quanh chữ có dấu ghép.
    expect(anchorKey("N ộ i dung hàng (T ổ ng SL s ả n ph ẩ m: 1)")).toBe("noidunghang(tongslsanpham:1)");
    expect(GOODS_ANCHORS.SHOPEE.test(anchorKey("N ộ i dung hàng (T ổ ng SL s ả n ph ẩ m: 1)"))).toBe(true);
    expect(GOODS_ANCHORS.SHOPEE.test(anchorKey("Tiền thu Người nhận:"))).toBe(false);
    expect(GOODS_ANCHORS.TIKTOK.test(anchorKey("Product NameSKUSeller SKU Qty"))).toBe(true);
    expect(GOODS_ANCHORS.TIKTOK.test(anchorKey("Tổng 3 mặt hàng"))).toBe(true);
    expect(GOODS_ANCHORS.TIKTOK.test(anchorKey("Qty Total: 3"))).toBe(false);
  });
});

describe("soi mảnh giữ của kiểu Rút gọn (pieceReport)", () => {
  const page = (over: Partial<PageGeometry>): PageGeometry => ({ width: 300, height: 400, rotate: 0, textItems: 0, lines: [], marks: [], ...over });
  const piece = { from: { left: 100, bottom: 100, right: 200, top: 200 } };

  it("mẩu chữ trọn trong mảnh → whole; vắt qua mép → cut; nằm hẳn ngoài → không tính", () => {
    const rep = pieceReport(
      page({
        runs: [
          { left: 110, bottom: 110, right: 150, top: 118 },
          { left: 190, bottom: 150, right: 230, top: 158 },
          { left: 110, bottom: 196, right: 150, top: 206 },
          { left: 210, bottom: 110, right: 250, top: 118 },
        ],
      }),
      [piece]
    );
    expect(rep.pieces[0].whole).toBe(1);
    expect(rep.pieces[0].cut).toHaveLength(2);
  });

  it("chạm mép trong sai số 0,6 pt thì coi là trọn, không báo cắt oan", () => {
    const rep = pieceReport(page({ runs: [{ left: 99.6, bottom: 100, right: 200.5, top: 120 }] }), [piece]);
    expect(rep.pieces[0]).toEqual({ whole: 1, cut: [] });
  });

  it("ảnh (QR) trọn trong mảnh / bị cắt / bị bỏ", () => {
    const img = (left: number, bottom: number) => ({ kind: "image" as const, white: false, left, bottom, right: left + 40, top: bottom + 40 });
    const rep = pieceReport(page({ marks: [img(120, 120), img(180, 120), img(10, 10)] }), [piece]);
    expect(rep.codes.whole).toBe(1);
    expect(rep.codes.cut).toHaveLength(1);
    expect(rep.codes.dropped).toBe(1);
  });

  it("tem mẫu SPX (vẽ theo số đo tem thật): bảy mảnh của khuôn Rút gọn không cắt ngang mẩu chữ nào, mã vạch nằm trọn", async () => {
    const spx = LABEL_MOLDS.find((m) => m.key === "sample-shopee-spx")!;
    for (const n of [1, 13]) {
      const geo = await readLabelGeometry(await label(ChannelName.SHOPEE, n));
      const rep = pieceReport(geo.pages[0], spx.compact!.keep);
      rep.pieces.forEach((p, i) => expect(p.cut, `mảnh ${i + 1}, đơn ${n} dòng`).toEqual([]));
      expect(rep.codes.cut).toEqual([]);
      expect(rep.codes.whole).toBeGreaterThanOrEqual(1);
      // Mỗi mảnh đều có chữ: dải đầu, Đến, mã phụ dưới QR, ngày đặt, nhãn tiền thu, số tiền, mã phân tuyến.
      for (const p of rep.pieces) expect(p.whole).toBeGreaterThan(0);
    }
  });
});

describe("khối mực: QR / mã vạch vẽ bằng nét (inkBlocks)", () => {
  const page = (over: Partial<PageGeometry>): PageGeometry => ({ width: 300, height: 400, rotate: 0, textItems: 0, lines: [], marks: [], ...over });
  const fill = (left: number, bottom: number, w: number, h: number, white = false) => ({ kind: "fill" as const, white, left, bottom, right: left + w, top: bottom + h });

  it("các ô nhỏ nằm sát nhau gom thành MỘT khối; ô lẻ ở xa và ô trắng không tính", () => {
    const cells = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if ((r + c) % 2 === 0) cells.push(fill(20 + c * 4, 100 + r * 4, 4, 4));
    const blocks = inkBlocks(page({ marks: [...cells, fill(200, 300, 3, 3), fill(100, 20, 60, 30, true)] }));
    expect(blocks).toHaveLength(1);
    expect(blocks[0].left).toBe(20);
    expect(blocks[0].right - blocks[0].left).toBe(40);
    expect(blocks[0].top - blocks[0].bottom).toBe(40);
    expect(blocks[0].parts).toBe(50);
  });

  it("một đường tô lớn (cả mã là một nét vẽ) vẫn là một khối; nền tô gần kín trang bị bỏ", () => {
    const blocks = inkBlocks(page({ marks: [fill(50, 300, 150, 40), fill(0, 0, 299, 399)] }));
    expect(blocks).toEqual([{ left: 50, bottom: 300, right: 200, top: 340, parts: 1 }]);
  });

  it("tem mẫu SPX: thấy mã QR (ô vuông) và mã vạch đúng chỗ đã vẽ", async () => {
    const geo = await readLabelGeometry(await label(ChannelName.SHOPEE, 3));
    const blocks = inkBlocks(geo.pages[0]);
    const qr = blocks.find((b) => Math.abs(b.right - b.left - (b.top - b.bottom)) < 3 && b.right - b.left > 50)!;
    expect(qr.bottom).toBeCloseTo(FAKE_SPX.qr.bottom, 0);
    expect(qr.top).toBeCloseTo(FAKE_SPX.qr.top, 0);
    // Mã vạch mẫu có khe rộng hơn 1,5 pt nên ra vài khối — khối nào cũng cao đúng bằng mã vạch.
    const bar = blocks.find((b) => b.bottom > 380)!;
    expect(bar.bottom).toBeCloseTo(FAKE_SPX.barcode.bottom, 0);
    expect(bar.top).toBeCloseTo(FAKE_SPX.barcode.top, 0);
  });
});

describe("tem TikTok mẫu vẽ theo số đo tem thật (Standard shipping, 10/12)", () => {
  it("có mã vạch và HAI mã QR đúng chỗ đo được; cả hai nằm TRÊN khung Hubsell in", async () => {
    const geo = await readLabelGeometry(await label(ChannelName.TIKTOK, 3));
    const blocks = inkBlocks(geo.pages[0]);
    const squares = blocks.filter((b) => Math.abs(b.right - b.left - (b.top - b.bottom)) < 3 && b.right - b.left > 35);
    expect(squares).toHaveLength(2);
    const big = squares.find((b) => b.right - b.left > 55)!;
    const small = squares.find((b) => b.right - b.left < 55)!;
    expect(big.left).toBeCloseTo(FAKE_TIKTOK.qr.left, 0);
    expect(big.bottom).toBeCloseTo(FAKE_TIKTOK.qr.bottom, 0);
    expect(small.left).toBeCloseTo(FAKE_TIKTOK.smallQr.left, 0);
    expect(small.bottom).toBeCloseTo(FAKE_TIKTOK.smallQr.bottom, 0);
    const zoneTop = LABEL_MOLDS.find((m) => m.key === "tiktok-packing-slip")!.zone.top;
    for (const b of blocks) expect(b.bottom).toBeGreaterThan(zoneTop);
    expect(FAKE_TIKTOK.bottom).toBeGreaterThan(zoneTop);
  });
});
