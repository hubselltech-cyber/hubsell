// ============================================================
// PROBE CHI DOC: HINH DANG VAN DON THAT cua san — do de dien SO KHUON TEM
// (src/config/label-molds.ts) va tra loi cac gia thuyet cua docs/CHU-THICH-VAN-DON-KHAO-SAT.md
// muc 6 + 10.16 TRUOC khi bat chu thich tren van don cho khach.
//
//   npx tsx scripts/label-shape-probe.ts "<shopName>" [SHOPEE|TIKTOK|LAZADA] [so don, mac dinh 5] [so don do them, mac dinh 2]
//   vd: npx tsx scripts/label-shape-probe.ts "ANO Official" TIKTOK 8 2
//
//   npx tsx scripts/label-shape-probe.ts --auto <SHOPEE|TIKTOK|LAZADA> [so don] [so don do them] [thu hang, mac dinh 1]
//   TU CHON GIAN: lay gian CON UY QUYEN co nhieu don Da xu ly nhat TAO TRONG 3 NGAY GAN DAY (doi bang
//   PROBE_DAYS) — don Da xu ly cu hon la don ton, san khong cho in nua (do 09/12: ba gian dong don
//   ton nhat deu bi tu choi). Gian khong tra duoc phieu nao thi tu chuyen gian ke, toi da 4 gian, moi
//   gian bo sau 2 don hong lien tiep. Che do nay KHONG in ten gian, chi in 6 ky tu cuoi cua ma gian.
//
// Lam gi: lay N don DA XU LY gan nhat cua gian (don con in duoc phieu), uu tien don NHIEU
// DONG HANG, goi dung ham dang dung de in (adapter.fetchLabels, tung don) roi do tung tep:
//   dong 1  so trang, kho trang (pt), co lop chu khong, bao nhieu net ve / anh;
//   dong 2  VUNG HANG HOA: khung (pt, goc duoi-trai — dung he cua LabelMold.zone), do tu net ke
//           quanh dong moc hay chi uoc luong, trong vung co dong la khong, ma vach / anh gan
//           nhat cach bao nhieu mm, dai giay trong lon nhat cua trang.
// Cuoi cung gom theo hang van chuyen + kho trang va in DONG KHUON GOI Y.
//
// Gia thuyet tra loi:
//   G1  vung hang hoa nam CUNG cho voi moi don cung hang?   → bang tom tat (do lech top / bottom)
//   G2  46 mm dung voi J&T? hang khac bao nhieu?            → nhu tren
//   G3  trang 2 tro di la phan tran cua bang san pham?      → cot pages doi chieu items + dong p2
//   G4  tep co lop chu + dong moc dung nhu da doan?         → cot text + head
//   G5  trong vung khong co gi ngoai noi dung hang?         → cot odd + dong "!! la"
//   G7  ma vach / QR cach vung bao xa (ne >= 5 mm du khong) → cot code
//   G6  (LAZADA) xin kem danh sach mon thi danh sach nam o dau, tem co doi cho khong
//   G11 (TIKTOK) tem tran SHIPPING_LABEL de trong nua duoi hay phong kin trang
//   G12 (SHOPEE) get_shipping_document_data_info tra gi (duoc tu dung tem khong)
// G6 / G11 / G12 chi chay voi [so don do them] don dau (mac dinh 2; dat 0 de bo qua).
//
// SO LENH GOI SAN: moi don toi da ~3 lenh lay phieu (nhu luc in). Moi don "do them":
//   TikTok +1 lenh shipping_documents + 1 lan tai tep; Lazada +1 lenh document/get + 1 lan tai
//   tep; Shopee +1 lenh get_shipping_document_data_info (KHONG gui recipient_address_info).
//   Deu la lenh DOC cua don chua ban giao — khong doi trang thai don.
//   Duong dan + tham so cua lenh Shopee G12 lay theo tri nho va SDK cong dong, CHUA doi chieu
//   duoc tai lieu chinh thuc (open.shopee.com chan doc tu dong): san bao loi tham so thi day
//   la cau tra loi can ghi lai, khong phai loi script.
//
// PROBE_DUMP=1 (bien moi truong): in them BO CUC trang dau cua don dau tien — moi net ke ngang va
// moi dong chu kem vi tri, de viet luat do khi tem khong co dong moc quen thuoc. Chu duoc CHE
// (chu cai → x, chu so → 9); rieng tu khoa hang hoa / tien thu / chu ky / nguoi nhan thi giu nguyen de nhan ra dong.
//
// KHONG ghi bang nghiep vu, KHONG luu tep, KHONG in ten / SDT / dia chi nguoi mua: chi in dong
// chu nam trong vung hang hoa va cac dong co chu "hang / san pham"; G12 chi in TEN truong + kieu
// du lieu, khong in gia tri. Chu in ra KHONG DAU, dong ngan: Render Shell hien loi ky tu co dau.
//
// BO NHO: pdf.js nap ~115 MB va khong tu tra lai (xem label-overlay/read-page.ts) — chay luc
// vang, giu so don <= 20; dong cuoi in RSS cua tien trinh.
//
// PROBE_SAVED=1: KHONG goi san - doc TEM DA IN tu kho luu van don (label-archive, ban GOC cua san) cua cac don co
// moc in trong PROBE_DAYS ngay, moi trang thai don. Dung cho hang ma don roi "Da xu ly" qua nhanh (SPX Instant / hoa
// toc: tai xe lay hang trong vai phut, san khong cho in lai) va de do nhieu hang ma khong ton lenh goi san. Chi gian
// dang bat "Luu van don" moi co tep. Che do nay bo qua phan do them G6 / G11 / G12.
//
// Chay tren Render shell worker (token gian chi co o DB prod). Tren may dev: dat
// FULFILLMENT_FAKE=1 → tem + cac loai phieu "do them" lay tu san gia lap, KHONG goi san that.
// ============================================================

import "dotenv/config";
import { ChannelName, ShippingStatus, type Channel } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { PDFDocument } from "pdf-lib";
import { LABEL_MOLDS } from "../src/config/label-molds";
import { embedPrintFonts } from "../src/services/label-print/paint-pdf";
import { renderOrderLabel } from "../src/services/label-print/render";
import { PRINT_SAMPLES } from "../src/services/label-print/samples";
import { DEFAULT_PRINT_TEMPLATE, PRINT_LAYOUTS, type PrintLayout } from "../src/services/label-print/template/schema";
import { moldFitsCarrier, moldFitsPage, moldPlacement } from "../src/services/label-print/molds/resolve";
import { platformFetch } from "../src/lib/platform-http";
import { getFulfillmentAdapter, type FulfillOrderRef } from "../src/services/fulfillment";
import { getLabelStore, loadSavedLabel } from "../src/services/label-archive";
import { buildFakeLabelPdf, type FakeLabelInput } from "../src/services/fulfillment/fake-label-pdf";
import { getShippingDocument } from "../src/integrations/tiktok/client";
import { getValidAccessToken } from "../src/integrations/tiktok/service";
import { getPackageDocument } from "../src/integrations/lazada/client";
import { getValidLazadaAccessToken } from "../src/integrations/lazada/service";
import { callShopPost, type ShopeeEnvelope } from "../src/integrations/shopee/client";
import { getShopeeConfig } from "../src/integrations/shopee/config";
import { getValidShopeeAccessToken } from "../src/integrations/shopee/service";
import {
  codeBoxes,
  inkBlocks,
  pieceReport,
  diffGeometry,
  emptyBands,
  gapBetween,
  horizontalRules,
  lowestInk,
  measureGoodsZone,
  readLabelGeometry,
  GOODS_ANCHORS,
  anchorKey,
  type GeoLine,
  type LabelGeometry,
  type PageGeometry,
} from "../src/services/label-print/molds/measure";

const MM = 25.4 / 72;
const FAKE = process.env.FULFILLMENT_FAKE === "1" && process.env.NODE_ENV !== "production";
/** Do lech (pt) con coi la "cung mot cho" giua cac don — bang sai so kho trang cua molds/resolve.ts. */
const FIXED_TOLERANCE = 2;

type Platform = keyof typeof GOODS_ANCHORS;

/** Bo dau tieng Viet + ky tu ngoai ASCII de doc duoc tren Render Shell. */
function ascii(s: string, max = 44): string {
  const t = s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/[^ -~]/g, "?")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max)}~` : t;
}
const mm = (pt: number) => (pt * MM).toFixed(0);
const pt = (n: number) => n.toFixed(1);
const rssMb = () => (process.memoryUsage().rss / 1024 / 1024).toFixed(0);
const errText = (err: unknown) => ascii(err instanceof Error ? err.message : String(err), 90);

/** Dong nghi la cua phan san pham tren phieu bat ky san nao — tim moc cho luat moi. */
const GOODS_HINT = /mặt hàng|sản phẩm|nội dung hàng|tổng sl|items?\b|sku|qty|số lượng/i;
/** Dong KHONG duoc nam trong vung hang hoa: tien thu ho, chu ky, ma van don, ma don. */
const ODD = /cod|thu hộ|tiền thu|chữ ký|ký nhận|mã vận|tracking|order id|người nhận|người gửi/i;
// Tem that ve chu co dau thanh manh roi ("N ộ i dung hàng") nen so them tren dang khong dau, khong khoang trang.
const GOODS_HINT_KEY = /mathang|sanpham|noidunghang|tongsl|productname|sellersku|qtytotal|soluong/;
const ODD_KEY = /thuho|tienthu|chuky|kynhan|mavandon|tracking|orderid|nguoinhan|nguoigui/;
const isGoodsHint = (text: string) => GOODS_HINT.test(text) || GOODS_HINT_KEY.test(anchorKey(text));
const isOdd = (text: string) => ODD.test(text) || ODD_KEY.test(anchorKey(text));
/** PROBE_RENDER=1: ve thu chu thich len tem that bang ham ve cua duong in (don mau PROBE_SAMPLE, mac dinh C = 3 dong). */
const RENDER = process.env.PROBE_RENDER === "1";
const RENDER_SAMPLE = process.env.PROBE_SAMPLE ?? "C";
/** PROBE_MESSAGE=1: ve thu kem DONG NHAN cua shop (cau mau co dinh) - de soi cho in o CHAN TEM (mold.footer). */
const RENDER_MESSAGE = process.env.PROBE_MESSAGE === "1" ? "Quay video khi mo hang de duoc ho tro doi tra nhe, cam on ban da mua hang cua shop" : "";
/** PROBE_LAYOUT=tail|compact|trim1|trim2 (mau khuyet: dung kem PROBE_SAMPLE=K - don mau co ghi chu): ve thu theo kieu mau do (ke ca kieu con THU tren khuon); mac dinh inside. */
const RENDER_LAYOUT: PrintLayout = (PRINT_LAYOUTS as readonly string[]).includes(process.env.PROBE_LAYOUT ?? "")
  ? (process.env.PROBE_LAYOUT as PrintLayout)
  : "inside";
/** PROBE_SAVED=1: doc tem da in tu kho luu van don thay cho goi san (xem dau tep). */
const SAVED = process.env.PROBE_SAVED === "1";
/** Chi do don cua hang van chuyen co ten chua chuoi nay (PROBE_CARRIER="J&T") — de do tung hang mot. */
const CARRIER = (process.env.PROBE_CARRIER ?? "").trim();

interface ProbeOrder {
  labelPrintedAt?: Date | null;
  id: string;
  orderCode: string;
  trackingCode: string | null;
  platformPackageId: string | null;
  itemCount: number;
  shippingCarrierName: string | null;
}

interface ZoneSample {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

// ── Doc tep ─────────────────────────────────────────────────────────────────

async function download(kind: "TIKTOK_FILE" | "LAZADA_FILE", url: string): Promise<Buffer | null> {
  try {
    const res = await platformFetch(kind, url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.subarray(0, 4).toString("latin1") === "%PDF" ? buf : null;
  } catch {
    return null;
  }
}

/** Tem cua san gia lap cho mot don — dung dung du lieu fake.ts dang dung, them loai phieu khac. */
async function fakeLabel(channel: Channel, o: ProbeOrder, variant: FakeLabelInput["variant"]): Promise<Buffer> {
  const row = await prisma.order.findUnique({
    where: { id: o.id },
    select: { items: { select: { productName: true, variantName: true, channelSku: true, quantity: true } } },
  });
  const pdf = await buildFakeLabelPdf({
    platform: channel.channelName,
    shopName: channel.shopName,
    orderCode: o.orderCode,
    trackingCode: o.trackingCode ?? `FAKE${o.orderCode.slice(-8)}`,
    carrierName: o.shippingCarrierName ?? "SPX Express",
    items: (row?.items ?? []).map((i) => ({ name: i.productName, variant: i.variantName, sku: i.channelSku, quantity: i.quantity })),
    variant,
  });
  return Buffer.from(pdf);
}

// ── In ket qua do ───────────────────────────────────────────────────────────

function shapeText(pdf: Buffer, geo: LabelGeometry): string {
  const p = geo.pages[0];
  const strokes = p.marks.filter((m) => m.kind !== "image").length;
  const images = p.marks.filter((m) => m.kind === "image").length;
  return (
    `${(pdf.length / 1024).toFixed(0)}KB pages=${geo.pageCount} ${pt(p.width)}x${pt(p.height)}pt` +
    `(${mm(p.width)}x${mm(p.height)}mm) text=${p.textItems} net=${strokes} anh=${images}` +
    (p.rotate ? ` !! XOAY ${p.rotate} do` : "")
  );
}

function bandText(page: PageGeometry): string {
  const band = emptyBands(page)[0];
  if (!band) return "trong=khong co";
  return `trong lon nhat y=${mm(band.bottom)}..${mm(band.top)}mm (cao ${mm(band.top - band.bottom)}mm)`;
}

/** In dong "vung hang hoa" cua trang dau; tra mau do de gom theo hang. */
function reportZone(platform: Platform, page: PageGeometry): ZoneSample | null {
  if (page.textItems === 0) {
    console.log("   vung: KHONG CO LOP CHU (tem la anh) - script khong do duoc, phai nhin tep");
    return null;
  }
  const zone = measureGoodsZone(platform, page);
  if (!zone) {
    console.log(`   vung: KHONG THAY DONG MOC | ${bandText(page)}`);
    for (const l of page.lines.filter((x) => isGoodsHint(x.text)).slice(0, 4)) {
      console.log(`   goi y y=${mm(l.y)}mm(${((l.y / page.height) * 100).toFixed(0)}%) "${ascii(l.text, 50)}"`);
    }
    return null;
  }
  const inside = page.lines.filter((l) => l.y <= zone.top && l.y >= zone.bottom && l !== zone.anchor);
  const odd = inside.filter((l) => isOdd(l.text));
  const codes = codeBoxes(page);
  const nearest = codes.length ? Math.min(...codes.map((c) => gapBetween(zone, c))) : null;
  console.log(
    `   vung[${zone.how}] L${pt(zone.left)} B${pt(zone.bottom)} R${pt(zone.right)} T${pt(zone.top)}pt ` +
      `(cao ${mm(zone.top - zone.bottom)}mm, dinh cach day ${mm(zone.top)}mm) inZone=${inside.length} odd=${odd.length} ` +
      `code=${nearest === null ? "khong thay" : `${mm(nearest)}mm`} head="${ascii(zone.anchor.text, 24)}"`
  );
  console.log(`   ${bandText(page)}`);
  // Ma vach / QR / anh nam TRONG khung vua do (tem Shopee SPX co QR o goc phai cua o noi dung hang):
  // khuon phai ne chung, nen in toa do de so giua cac don.
  for (const c of codes.filter((c) => gapBetween(zone, c) === 0).slice(0, 3)) {
    console.log(`   trong vung co ma/anh L${pt(c.left)} B${pt(c.bottom)} R${pt(c.right)} T${pt(c.top)}pt`);
  }
  if (inside.length) {
    const low = inside.reduce((a, b) => (a.y < b.y ? a : b));
    const wide = inside.reduce((a, b) => (a.right > b.right ? a : b));
    console.log(`   chu trong vung: thap nhat y=${pt(low.y)}pt | phai nhat x=${pt(wide.right)}pt (dong y=${pt(wide.y)}pt)`);
  }
  for (const l of odd.slice(0, 3)) console.log(`   !! la y=${mm(l.y)}mm "${ascii(l.text, 50)}"`);
  return { left: zone.left, right: zone.right, top: zone.top, bottom: zone.bottom, width: page.width, height: page.height };
}

/**
 * Soi KHUON THAT (ke ca khuon dang "thu") tren trang dau cua tem that: khung cua khuon co cat ngang
 * dong chu nao khong, co trum len ma vach / QR / anh nao khong, co cat net ke nao khong. Khung to
 * trang toan bo roi ve chu thich len, nen dong bi "cat ngang" = dong con ho ra mot nua.
 */
function reportMolds(platform: Platform, page: PageGeometry, carrier: string | null): void {
  const molds = LABEL_MOLDS.filter(
    (m) => !m.sampleOnly && m.platform === platform && moldFitsPage(m, page) && moldFitsCarrier(m, carrier)
  );
  if (molds.length === 0) {
    console.log("   khuon: CHUA co khuon that cho to nay (hang van chuyen / kho trang chua do) -> in nguyen phieu san");
    return;
  }
  const m = molds[0];
  const z = m.zone;
  const hit = (l: GeoLine) => l.x < z.right && l.right > z.left && l.y < z.top && l.y + l.height > z.bottom;
  const within = (l: GeoLine) => l.x >= z.left && l.right <= z.right && l.y >= z.bottom && l.y + l.height <= z.top;
  const touched = page.lines.filter(hit);
  const cut = touched.filter((l) => !within(l));
  const codes = codeBoxes(page);
  const codesIn = codes.filter((c) => gapBetween(z, c) === 0);
  const gaps = codes.map((c) => gapBetween(z, c)).filter((g) => g > 0);
  const rulesCut = horizontalRules(page, 0.25).filter(
    (r) => r.y > z.bottom && r.y < z.top && r.left < z.right && r.right > z.left && !(r.left >= z.left && r.right <= z.right)
  );
  console.log(
    `   khuon ${m.key}${m.trial ? " (THU)" : ""}: che ${touched.length - cut.length} dong | CAT NGANG ${cut.length} dong | ` +
      `ma/anh trong khung ${codesIn.length} | net ke bi cat ${rulesCut.length} | ma ngoai khung gan nhat ${gaps.length ? `${pt(Math.min(...gaps))}pt` : "khong co"}`
  );
  const mask = (t: string) => ascii(t, 36).replace(/[A-Za-z]/g, "x").replace(/[0-9]/g, "9");
  for (const l of cut.slice(0, 4)) {
    console.log(`   !! cat ngang y=${pt(l.y)}..${pt(l.y + l.height)}pt x=${pt(l.x)}..${pt(l.right)}pt "${mask(l.text)}"`);
  }
  for (const c of codesIn.slice(0, 2)) console.log(`   !! ma/anh trong khung L${pt(c.left)} B${pt(c.bottom)} R${pt(c.right)} T${pt(c.top)}pt`);
  for (const r of rulesCut.slice(0, 2)) console.log(`   !! net ke bi cat y=${pt(r.y)}pt x=${pt(r.left)}..${pt(r.right)}pt`);
}

/**
 * VE THU (PROBE_RENDER=1): chay DUNG ham ve cua duong in (renderOrderLabel) len tem that voi mot don
 * mau 3 mon, cho dung ca khuon dang thu, roi do lai tep ket qua. Kiem he toa do: chu Hubsell ve them
 * phai nam TRONG khung cua khuon khi doc bang cung bo do (trang xoay / MediaBox lech goc se lo o day).
 * Tep ket qua khong luu, khong gui di dau.
 */
async function reportRender(platform: Platform, pdf: Buffer, base: LabelGeometry, carrier: string | null): Promise<void> {
  const out = await PDFDocument.create();
  const fonts = await embedPrintFonts(out);
  const facts = (PRINT_SAMPLES.find((x) => x.key === RENDER_SAMPLE) ?? PRINT_SAMPLES[0]).facts;
  const res = await renderOrderLabel(out, fonts, {
    labelPdf: pdf,
    platform: platform as ChannelName,
    facts,
    template: { ...DEFAULT_PRINT_TEMPLATE, enabled: true, layout: RENDER_LAYOUT, shopMessage: RENDER_MESSAGE },
    carrier,
    allowSampleMolds: false,
    allowTrialMolds: true,
  });
  if (!res.applied) {
    console.log(`   ve thu: KHONG ve (${res.skipped})`);
    return;
  }
  // Khung cua DUNG kieu mau vua ve (kieu chua do tren khuon nay thi duong in tu ve inside).
  const placed = moldPlacement(LABEL_MOLDS.find((m) => m.key === res.moldKey)!, res.layout ?? "inside", { allowTrial: true });
  // Mau khuyet co AP that khong: don mau phai co ghi chu thi khung phu moi la khung ghi chu cua mau khuyet.
  const tn = placed.trim?.notes;
  const trim =
    placed.trim && tn && res.footer && Math.abs(res.footer.frame.height - (tn.top - tn.bottom)) < 0.01 && Math.abs(res.footer.frame.width - (tn.right - tn.left)) < 0.01
      ? placed.trim
      : null;
  // Khung chinh: mau khuyet co the thu khung chinh lai (trim.zone - TikTok khuyet 2).
  const z = trim?.zone ?? placed.zone;
  const foot = trim ? null : res.footer ? placed.footer : null;
  const geo = await readLabelGeometry(Buffer.from(await out.save()));
  const d = diffGeometry(base, geo);
  const added = d.added.filter((a) => a.page === 1);
  const inside = (a: (typeof added)[number], r: { left: number; bottom: number; right: number; top: number }) =>
    a.line.x >= r.left - 1 && a.line.right <= r.right + 1 && a.line.y >= r.bottom - 1 && a.line.y + a.line.height <= r.top + 1;
  const outside = added.filter((a) => !inside(a, z) && !(foot && inside(a, foot)) && !(trim && inside(a, trim.notes)));
  const p = geo.pages[0];
  // Vien khung Hubsell ve (o to trang + net vien): tim net ve nao trong tep ket qua nam sat khung nhat.
  const off = (m: { left: number; bottom: number; right: number; top: number }) =>
    Math.max(Math.abs(m.left - z.left), Math.abs(m.right - z.right), Math.abs(m.top - z.top), Math.abs(m.bottom - z.bottom));
  const w = [...p.marks].sort((m1, m2) => off(m1) - off(m2))[0];
  const fits = w !== undefined && off(w) < 1.5;
  console.log(
    `   ve thu ${res.moldKey} [${res.layout ?? "inside"}]: trang ${geo.pageCount} (goc ${base.pageCount}) xoay=${p.rotate} | them ${added.length} dong, NGOAI KHUNG ${outside.length} | ` +
      `vien khung ${w ? `L${pt(w.left)} B${pt(w.bottom)} R${pt(w.right)} T${pt(w.top)}` : "khong thay"} ${fits ? "= DUNG KHUNG" : "!! LECH KHUNG"} | ` +
      `dong goc giu cho ${d.kept}, mat ${d.gone.length} | to kem ${res.extraSheets}`
  );
  for (const a of outside.slice(0, 3)) console.log(`   !! chu ve them ngoai khung y=${pt(a.line.y)}pt x=${pt(a.line.x)}..${pt(a.line.right)}pt`);
  // CHAN TEM (dong nhan cua shop): khung co ve dung toa do khong, va no CHE nhung gi cua tem goc -
  // mau chu nam TRON trong khung (bi che han, chap nhan) hay bi mep khung CAT NGANG (in ra do dang), co ma / net ke nao khong.
  if (foot) {
    const offF = (m: { left: number; bottom: number; right: number; top: number }) =>
      Math.max(Math.abs(m.left - foot.left), Math.abs(m.right - foot.right), Math.abs(m.top - foot.top), Math.abs(m.bottom - foot.bottom));
    const wf = [...p.marks].sort((m1, m2) => offF(m1) - offF(m2))[0];
    const rep = pieceReport(base.pages[0], [{ from: foot }]);
    const rules = horizontalRules(base.pages[0]).filter((r) => r.y > foot.bottom + 0.5 && r.y < foot.top - 0.5 && r.right > foot.left && r.left < foot.right);
    const inFoot = added.filter((a) => inside(a, foot)).length;
    const clean = rep.pieces[0].cut.length === 0 && rep.codes.whole + rep.codes.cut.length === 0 && rules.length === 0;
    console.log(
      `   chan tem L${pt(foot.left)} B${pt(foot.bottom)} R${pt(foot.right)} T${pt(foot.top)}: vien ${wf && offF(wf) < 1.5 ? "DUNG KHUNG" : "!! LECH KHUNG"} | them ${inFoot} dong | ` +
        `che tron ${rep.pieces[0].whole} mau chu, CAT NGANG ${rep.pieces[0].cut.length} | ma/anh trong khung ${rep.codes.whole + rep.codes.cut.length} | net ke trong khung ${rules.length} ${clean ? "= SACH" : "!! XEM LAI"}`
    );
    for (const b of rep.pieces[0].cut.slice(0, 3)) console.log(`   !! chan tem cat chu x=${pt(b.left)}..${pt(b.right)} y=${pt(b.bottom)}..${pt(b.top)}pt`);
    const mask = (t: string) => ascii(t, 44).replace(/[A-Za-z]/g, "x").replace(/[0-9]/g, "9");
    for (const l of base.pages[0].lines.filter((l) => l.y < foot.top + 14 && l.y > foot.bottom - 2).slice(0, 6)) {
      console.log(`   . dong goc y=${pt(l.y)}..${pt(l.y + l.height)}pt x=${pt(l.x)}..${pt(l.right)}pt ${l.y + l.height * 0.75 <= foot.top ? "BI CHE" : "con"} "${mask(l.text)}"`);
    }
  } else if (RENDER_MESSAGE) console.log("   chan tem: khuon nay khong co cho o chan tem - dong nhan nam trong khung chinh");
  // PHU TRANG NGOAI KHUNG (khuon co `wipe`: khung Hubsell ke thang mep khung tem, hep hon phan phieu cua san): phan phu
  // trang che nhung gi cua tem goc - mau chu nam TRON trong (bi che han, la phieu cua san) hay bi mep CAT NGANG.
  if (placed.wipe.length > 0) {
    const rep = pieceReport(base.pages[0], placed.wipe.map((from) => ({ from })));
    const whole = rep.pieces.reduce((n, k) => n + k.whole, 0);
    const cuts = rep.pieces.flatMap((k) => k.cut);
    // Net ke cua tem nam sat mep tren phan phu trang (trong 1,5 pt) = net day tem: phai con nguyen, khong bi phu.
    const top = Math.max(...placed.wipe.map((c) => c.top));
    const near = horizontalRules(base.pages[0]).filter((r) => Math.abs(r.y - top) < 3).map((r) => pt(r.y));
    console.log(
      `   phu trang ngoai khung ${placed.wipe.map((c) => `L${pt(c.left)} B${pt(c.bottom)} R${pt(c.right)} T${pt(c.top)}`).join(" + ")}: ` +
        `che tron ${whole} mau chu, CAT NGANG ${cuts.length} | ma/anh che ${rep.codes.whole} cat ${rep.codes.cut.length} | ` +
        `net ke ngang cua tem quanh mep tren (y): ${[...new Set(near)].join(", ") || "khong co"} | khung chinh dinh ${pt(z.top)} ${cuts.length === 0 && rep.codes.cut.length === 0 ? "= SACH" : "!! XEM LAI"}`
    );
    for (const b of cuts.slice(0, 4)) console.log(`   !! mep phu trang cat chu x=${pt(b.left)}..${pt(b.right)} y=${pt(b.bottom)}..${pt(b.top)}pt`);
  }
  // MAU KHUYET: phan tem bi xoa trang (cover) che nhung gi cua tem goc - mau chu / ma nam TRON trong phan xoa
  // (bi che han) hay bi mep CAT NGANG (in ra do dang); manh dat lai (tien thu) co lay tron chu khong; khung ghi chu
  // co ve dung toa do khong. Co manh dat lai thi tep ket qua chua them lop chu cua trang goc -> so "them / NGOAI KHUNG" o tren khong dung duoc.
  if (trim) {
    const page0 = base.pages[0];
    const tol = 0.6;
    const share = (b: { left: number; bottom: number; right: number; top: number }) => {
      const area = Math.max(0.01, (b.right - b.left) * (b.top - b.bottom));
      let hit = 0;
      // Mau khuyet thu khung chinh lai: khung chinh moi cung phu trang phan phieu cua san -> tinh chung voi phan xoa.
      // Khuon co phan phu trang ngoai khung (`wipe`) thi phan do + khung chinh cung tinh.
      for (const c of trim.zone || placed.wipe.length > 0 ? [...trim.cover, ...placed.wipe, z] : trim.cover) {
        const w = Math.min(b.right, c.right + tol) - Math.max(b.left, c.left - tol);
        const h = Math.min(b.top, c.top + tol) - Math.max(b.bottom, c.bottom - tol);
        if (w > 0 && h > 0) hit += w * h;
      }
      return hit / area;
    };
    const sort = <T extends { left: number; bottom: number; right: number; top: number }>(list: T[]) => ({
      hidden: list.filter((b) => share(b) > 0.98),
      cut: list.filter((b) => share(b) > 0.03 && share(b) <= 0.98),
    });
    const runs = sort(page0.runs ?? []);
    const codes = sort(codeBoxes(page0));
    // Khoi muc RONG HON phan xoa = khung / luoi ke cua ca tem (ve thu 10/12: tem TikTok ke o bang mieng to, gom thanh
    // mot khoi L14,8..R280,6 x B140..T339) - khong phai ma, khong tinh la bi cat. Ma QR / ma vach that thi dem bang
    // CAC O MUC NHO (moi chieu <= 8 pt, khong phai net ke manh) nam trong phan xoa.
    const coverW = Math.max(...trim.cover.map((c) => c.right - c.left));
    const coverH = Math.max(...trim.cover.map((c) => c.top - c.bottom));
    const blocks = sort(inkBlocks(page0).filter((b) => b.right - b.left <= coverW + 2 && b.top - b.bottom <= coverH + 2));
    const dots = page0.marks.filter((mk) => {
      const w = mk.right - mk.left;
      const h = mk.top - mk.bottom;
      return mk.kind === "fill" && !mk.white && w <= 8 && h <= 8 && Math.min(w, h) >= 0.8 && share(mk) > 0.5;
    }).length;
    const keep = pieceReport(page0, trim.keep);
    const keepCuts = keep.pieces.reduce((n, k) => n + k.cut.length, 0);
    const n = trim.notes;
    const offN = (m: { left: number; bottom: number; right: number; top: number }) =>
      Math.max(Math.abs(m.left - n.left), Math.abs(m.right - n.right), Math.abs(m.top - n.top), Math.abs(m.bottom - n.bottom));
    const wn = [...p.marks].sort((m1, m2) => offN(m1) - offN(m2))[0];
    // Khung ghi chu KHUYET GOC (hinh chu L om o ma QR): khong co mot o chu nhat trum ca khung - tim hai manh phu trang.
    const near = (r: { left: number; bottom: number; right: number; top: number }) =>
      p.marks.some((mk) => Math.max(Math.abs(mk.left - r.left), Math.abs(mk.right - r.right), Math.abs(mk.top - r.top), Math.abs(mk.bottom - r.bottom)) < 1.5);
    const frameOk = trim.notch
      ? near({ left: n.left + trim.notch.width, bottom: n.top - trim.notch.height, right: n.right, top: n.top }) &&
        near({ left: n.left, bottom: n.bottom, right: n.right, top: n.top - trim.notch.height })
      : wn !== undefined && offN(wn) < 1.5;
    const clean = frameOk && runs.cut.length === 0 && codes.cut.length === 0 && blocks.cut.length === 0 && keepCuts === 0 && dots < 20;
    console.log(
      `   mau khuyet [${res.layout}] khung ghi chu L${pt(n.left)} B${pt(n.bottom)} R${pt(n.right)} T${pt(n.top)}: vien ${frameOk ? "DUNG KHUNG" : "!! LECH KHUNG"} | ` +
        `phan xoa che tron ${runs.hidden.length} mau chu, CAT NGANG ${runs.cut.length} | anh bi che ${codes.hidden.length} cat ${codes.cut.length} | ` +
        `khoi muc (QR / ma vach) bi che ${blocks.hidden.length} cat ${blocks.cut.length}, o muc nho trong phan xoa ${dots} | ` +
        `manh dat lai: ${keep.pieces.map((k, i) => `[${i + 1}] tron ${k.whole} cat ${k.cut.length}`).join(" ") || "khong co"}` +
        `${trim.keep.length === 0 ? ` | them trong khung ghi chu ${added.filter((a) => inside(a, n)).length} dong` : ""} ${clean ? "= SACH" : "!! XEM LAI"}`
    );
    for (const b of runs.cut.slice(0, 4)) console.log(`   !! mep phan xoa cat chu x=${pt(b.left)}..${pt(b.right)} y=${pt(b.bottom)}..${pt(b.top)}pt`);
    for (const b of [...codes.cut, ...blocks.cut].slice(0, 4)) console.log(`   !! mep phan xoa cat ma / khoi muc L${pt(b.left)} B${pt(b.bottom)} R${pt(b.right)} T${pt(b.top)}pt`);
    for (const b of [...codes.hidden, ...blocks.hidden].slice(0, 4)) console.log(`   . ma / khoi muc BI CHE L${pt(b.left)} B${pt(b.bottom)} R${pt(b.right)} T${pt(b.top)}pt`);
    keep.pieces.forEach((k, i) => {
      for (const b of k.cut.slice(0, 2)) console.log(`   !! manh dat lai [${i + 1}] cat chu x=${pt(b.left)}..${pt(b.right)} y=${pt(b.bottom)}..${pt(b.top)}pt`);
    });
    // Cac dong goc nam trong phan bi xoa (noi dung da che: chu cai -> x, chu so -> 9) - de biet mau khuyet bo nhung dong nao.
    const mask = (t: string) => ascii(t, 44).replace(/[A-Za-z]/g, "x").replace(/[0-9]/g, "9");
    const lineBox = (l: GeoLine) => ({ left: l.x, right: l.right, bottom: l.y, top: l.y + l.height });
    for (const l of page0.lines.filter((l) => share(lineBox(l)) > 0.03).slice(0, 14)) {
      console.log(`   . dong goc y=${pt(l.y)}..${pt(l.y + l.height)}pt x=${pt(l.x)}..${pt(l.right)}pt ${share(lineBox(l)) > 0.98 ? "BI CHE" : "che mot phan (dong gom nhieu cot)"} "${mask(l.text)}"`);
    }
  } else if (res.layout === "trim1" || res.layout === "trim2") {
    console.log("   mau khuyet: don mau khong co ghi chu -> khong khuyet (chay kem PROBE_SAMPLE=K)");
  }
  // Rut gon: tep ket qua van chua du lop chu cua trang goc (phan ngoai khung cat chi KHONG IN RA), nen so
  // "them / NGOAI KHUNG" o tren khong noi len gi. Cai can soi la tung MANH GIU tren trang GOC: co mau chu
  // hay ma vach nao nam vat qua mep manh (se in ra do dang) khong.
  const mold = LABEL_MOLDS.find((m) => m.key === res.moldKey)!;
  if (res.layout === "compact" && mold.compact) {
    const rep = pieceReport(base.pages[0], mold.compact.keep);
    const cuts = rep.pieces.reduce((s, p) => s + p.cut.length, 0);
    console.log(
      `   manh giu: ${rep.pieces.map((p, i) => `[${i + 1}] tron ${p.whole} cat ${p.cut.length}`).join(" | ")} | ` +
        `ma/anh tron ${rep.codes.whole} cat ${rep.codes.cut.length} bo ${rep.codes.dropped} ${cuts + rep.codes.cut.length === 0 ? "= SACH" : "!! CO CHO BI CAT"}`
    );
    rep.pieces.forEach((p, i) => {
      for (const b of p.cut.slice(0, 3)) {
        const f = mold.compact!.keep[i].from;
        console.log(`   !! manh [${i + 1}] (L${pt(f.left)} B${pt(f.bottom)} R${pt(f.right)} T${pt(f.top)}) cat chu x=${pt(b.left)}..${pt(b.right)} y=${pt(b.bottom)}..${pt(b.top)}pt`);
      }
    });
    for (const c of rep.codes.cut.slice(0, 3)) console.log(`   !! ma/anh bi cat L${pt(c.left)} B${pt(c.bottom)} R${pt(c.right)} T${pt(c.top)}pt`);
  }
}

/** Bo cuc trang (PROBE_DUMP=1): net ke ngang + dong chu da che noi dung. */
function dumpLayout(page: PageGeometry) {
  for (const r of horizontalRules(page, 0.25).slice(0, 30)) {
    console.log(`   R y=${pt(r.y)}pt(${mm(r.y)}mm) x=${pt(r.left)}..${pt(r.right)}pt`);
  }
  for (const c of codeBoxes(page).slice(0, 6)) {
    console.log(`   C ma/anh L${pt(c.left)} B${pt(c.bottom)} R${pt(c.right)} T${pt(c.top)}pt`);
  }
  // Khoi muc = ma QR / ma vach VE BANG NET (tem TikTok khong nhung anh): o vuong la QR, dai ngang la ma vach.
  for (const b of inkBlocks(page).slice(0, 10)) {
    const w = b.right - b.left;
    const h = b.top - b.bottom;
    const shape = Math.abs(w - h) <= Math.max(w, h) * 0.15 ? "VUONG" : w > h ? "ngang" : "doc";
    console.log(`   M khoi muc L${pt(b.left)} B${pt(b.bottom)} R${pt(b.right)} T${pt(b.top)}pt ${pt(w)}x${pt(h)} ${shape} n=${b.parts}`);
  }
  // Net ke DOC + o co vien (mep trai / phai cua cac o tren tem) - khong tinh thanh ma vach va o cua ma QR.
  const codeLike = [...codeBoxes(page), ...inkBlocks(page)];
  const inCode = (m: { left: number; bottom: number; right: number; top: number }) =>
    codeLike.some((c) => m.left >= c.left - 1 && m.right <= c.right + 1 && m.bottom >= c.bottom - 1 && m.top <= c.top + 1);
  const seen = new Set<string>();
  for (const m of page.marks) {
    if (m.white || m.kind === "image" || inCode(m)) continue;
    const w = m.right - m.left;
    const h = m.top - m.bottom;
    const line =
      w <= 2 && h >= 12
        ? `V net doc x=${pt((m.left + m.right) / 2)}pt y=${pt(m.bottom)}..${pt(m.top)}pt`
        : m.kind === "stroke" && w >= 20 && h >= 10
          ? `B o vien L${pt(m.left)} B${pt(m.bottom)} R${pt(m.right)} T${pt(m.top)}pt`
          : "";
    if (line && !seen.has(line) && seen.size < 40) {
      seen.add(line);
      console.log(`   ${line}`);
    }
  }
  const k = { stroke: 0, fill: 0, image: 0, white: 0 };
  for (const m of page.marks) {
    k[m.kind] += 1;
    if (m.white) k.white += 1;
  }
  console.log(`   net ve: ke ${k.stroke} | to ${k.fill} (trang ${k.white}) | anh ${k.image}`);
  for (const l of page.lines.slice(0, 70)) {
    // Chi giu nguyen dung TU KHOA khop; moi chu con lai (ten shop, ten nguoi, ma don) deu che.
    const mask = (t: string) => ascii(t, 40).replace(/[A-Za-z]/g, "x").replace(/[0-9]/g, "9");
    const m = GOODS_HINT.exec(l.text) ?? ODD.exec(l.text);
    const shown = m ? `${mask(l.text.slice(0, m.index))}${ascii(m[0], 20)}${mask(l.text.slice(m.index + m[0].length))}` : mask(l.text);
    console.log(`   T y=${pt(l.y)}pt x=${pt(l.x)}..${pt(l.right)} h=${pt(l.height)} "${shown}"`);
  }
}

function yRange(lines: { page: number; line: GeoLine }[]): string {
  const byPage = new Map<number, number[]>();
  for (const l of lines) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l.line.y]);
  return [...byPage.entries()].map(([p, ys]) => `p${p}:${ys.length} dong y=${mm(Math.min(...ys))}..${mm(Math.max(...ys))}mm`).join(", ") || "0";
}

/** So tep dang in voi mot loai phieu khac cua cung kien. */
function reportVariant(tag: string, name: string, base: LabelGeometry, pdf: Buffer, variant: LabelGeometry) {
  const d = diffGeometry(base, variant);
  console.log(`${tag} | ${name}: ${shapeText(pdf, variant)}`);
  console.log(`   so voi tep dang in: giu nguyen cho ${d.kept} dong | mat ${yRange(d.gone)} | them ${yRange(d.added)}`);
  for (const a of d.added.filter((x) => isGoodsHint(x.line.text)).slice(0, 3)) {
    console.log(`   them p${a.page} y=${mm(a.line.y)}mm "${ascii(a.line.text, 50)}"`);
  }
  return d;
}

// ── G11: tem tran TikTok ────────────────────────────────────────────────────

async function probeTikTokBare(channel: Channel, o: ProbeOrder, tag: string, base: LabelGeometry): Promise<string> {
  let pdf: Buffer | null;
  if (FAKE) pdf = await fakeLabel(channel, o, "bare");
  else {
    if (!o.platformPackageId) return "chua luu ma kien";
    const auth = await getValidAccessToken(channel);
    const doc = await getShippingDocument({ ...auth, packageId: o.platformPackageId, documentType: "SHIPPING_LABEL" });
    const url = doc.doc_url?.trim();
    pdf = url ? await download("TIKTOK_FILE", url) : null;
  }
  if (!pdf) return "san khong tra tep SHIPPING_LABEL";
  const geo = await readLabelGeometry(pdf);
  const d = reportVariant(tag, "G11 tem tran", base, pdf, geo);
  const page = geo.pages[0];
  if (page.textItems === 0) return "tem tran la anh - phai nhin tep";
  if (d.gone.length === 0 && d.added.length === 0) return "GIONG HET tep dang in (san khong tra ban gop cho kien nay?)";
  const floor = lowestInk(page) ?? 0;
  const bottomBand = emptyBands(page).find((b) => b.bottom === 0);
  const same = Math.abs(page.width - base.pages[0].width) <= FIXED_TOLERANCE && Math.abs(page.height - base.pages[0].height) <= FIXED_TOLERANCE;
  console.log(
    `   tem tran: muc thap nhat y=${pt(floor)}pt(${mm(floor)}mm) | ${bottomBand ? `DE TRONG ${pt(bottomBand.top)}pt(${mm(bottomBand.top)}mm) o day` : "KHONG de trong o day"} | kho ${same ? "bang" : "KHAC"} tep dang in`
  );
  return bottomBand ? `de trong ${mm(bottomBand.top)}mm o day, giu cho ${d.kept} dong` : `kin trang (muc toi y=${mm(floor)}mm)`;
}

// ── G6: Lazada xin kem danh sach mon ────────────────────────────────────────

async function probeLazadaItemList(channel: Channel, o: ProbeOrder, tag: string, base: LabelGeometry): Promise<string> {
  let pdf: Buffer | null = null;
  if (FAKE) pdf = await fakeLabel(channel, o, "item-list");
  else {
    if (!o.platformPackageId) return "chua luu ma kien";
    const token = await getValidLazadaAccessToken(channel);
    const doc = await getPackageDocument(token, [o.platformPackageId], undefined, { printItemList: true });
    if (doc.pdfUrl) {
      pdf = await download("LAZADA_FILE", doc.pdfUrl);
      const m = !pdf && /\/oss\/galaxy\/proxy\/(.+)$/.exec(doc.pdfUrl);
      if (m) pdf = await download("LAZADA_FILE", `https://${m[1]}`);
    }
    if (!pdf && doc.file) {
      const decoded = Buffer.from(doc.file, "base64");
      pdf = decoded.subarray(0, 4).toString("latin1") === "%PDF" ? decoded : null;
    }
  }
  if (!pdf) return "san khong tra tep PDF khi xin kem danh sach";
  const geo = await readLabelGeometry(pdf);
  const d = reportVariant(tag, "G6 kem danh sach mon", base, pdf, geo);
  if (geo.pages[0].textItems === 0) return "tep la anh - phai nhin tep";
  if (d.added.length === 0) return "KHONG them dong nao (san bo qua print_item_list?)";
  const onLabelPage = d.added.filter((a) => a.page === 1).length;
  const moved = d.gone.length;
  if (onLabelPage === 0 && moved === 0) return `danh sach nam RIENG o trang sau (${geo.pageCount} trang), tem giu nguyen`;
  return `danh sach CHEN VAO trang tem: them ${onLabelPage} dong o trang 1, ${moved} dong cua tem doi cho`;
}

// ── G12: Shopee tu dung tem ─────────────────────────────────────────────────

/** Ten truong + kieu du lieu, KHONG in gia tri (co the la ten / dia chi nguoi nhan). */
function keysOf(value: unknown): string {
  if (!value || typeof value !== "object") return typeof value;
  if (Array.isArray(value)) return `[${value.length}]${value.length ? ` cua {${keysOf(value[0])}}` : ""}`;
  return Object.entries(value as Record<string, unknown>)
    .map(([k, v]) => `${k}:${Array.isArray(v) ? `[${v.length}]` : v === null ? "null" : typeof v === "object" ? "{..}" : typeof v}`)
    .join(" ");
}

function printWrapped(prefix: string, text: string) {
  for (let i = 0; i < text.length; i += 110) console.log(`${prefix}${text.slice(i, i + 110)}`);
}

async function probeShopeeDataInfo(channel: Channel, o: ProbeOrder, tag: string): Promise<string> {
  let response: Record<string, unknown> | undefined;
  if (FAKE) {
    // San gia lap: mau tra ve CHI de chay thu duong in ket qua, khong phai du lieu cua Shopee.
    response = { shipping_document_info: { tracking_number: "x", shipping_carrier: "x", cod_amount: 0 }, recipient_address_info: [] };
  } else {
    try {
      const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
      const raw = await callShopPost<ShopeeEnvelope & { response?: Record<string, unknown> }>(
        "/api/v2/logistics/get_shipping_document_data_info",
        accessToken,
        shopId,
        { order_sn: o.orderCode },
        "get_shipping_document_data_info",
        getShopeeConfig()
      );
      response = raw.response;
    } catch (err) {
      console.log(`${tag} | G12 data_info: SAN TU CHOI: ${errText(err)}`);
      return `san tu choi: ${errText(err)}`;
    }
  }
  console.log(`${tag} | G12 data_info${FAKE ? " (GIA LAP)" : ""}: truong tra ve = ${Object.keys(response ?? {}).join(", ") || "(rong)"}`);
  const info = response?.shipping_document_info;
  if (info) printWrapped("   shipping_document_info: ", keysOf(info));
  return info ? `tra shipping_document_info ${Object.keys(info as object).length} truong` : "khong co shipping_document_info";
}

// ── Chinh ───────────────────────────────────────────────────────────────────

/** So ngay gan day tinh la "don con in duoc" o che do tu chon — don Da xu ly cu hon la don ton, san khong cho in nua. */
const RECENT_DAYS = Math.min(30, Math.max(1, Number(process.env.PROBE_DAYS) || 3));

/**
 * Cac gian CON UY QUYEN cua mot san, xep theo so don Da xu ly TAO TRONG `RECENT_DAYS` ngay gan day.
 * Dieu kien IN ('PENDING','PROCESSED') de cau lenh di chi muc mot phan Order_stock_awaiting_ship_idx
 * (chi cac don chua giao), khong quet bang don.
 */
async function rankChannels(platform: string): Promise<{ channelId: string; orders: number }[]> {
  if (SAVED) {
    // Gian dang bat "Luu van don", xep theo so don CO MOC IN tao trong `RECENT_DAYS` ngay. Di chi muc
    // (channelId, createdAt) cua tung gian - chi vai chuc gian bat luu.
    const saved = await prisma.$queryRaw<{ channelId: string; n: bigint }[]>`
      SELECT o."channelId", count(*) AS n
      FROM "Order" o
      JOIN "Channel" c ON c."id" = o."channelId"
      WHERE c."channelName"::text = ${platform}
        AND c."labelArchiveEnabledAt" IS NOT NULL
        AND o."createdAt" >= (now() AT TIME ZONE 'utc') - (${RECENT_DAYS}::int * interval '1 day')
        AND o."labelPrintedAt" IS NOT NULL
        AND (${CARRIER} = '' OR o."shippingCarrierName" ILIKE '%' || ${CARRIER} || '%')
      GROUP BY o."channelId"
      ORDER BY n DESC
      LIMIT 10`;
    return saved.map((r) => ({ channelId: r.channelId, orders: Number(r.n) }));
  }
  const rows = await prisma.$queryRaw<{ channelId: string; n: bigint }[]>`
    SELECT o."channelId", count(*) AS n
    FROM "Order" o
    JOIN "Channel" c ON c."id" = o."channelId"
    WHERE o."shippingStatus" IN ('PENDING', 'PROCESSED')
      AND o."shippingStatus" = 'PROCESSED'
      AND o."createdAt" >= (now() AT TIME ZONE 'utc') - (${RECENT_DAYS}::int * interval '1 day')
      AND c."channelName"::text = ${platform}
      AND c."status" = 'ACTIVE'
      AND c."apiToken" IS NOT NULL
      AND c."refreshToken" IS NOT NULL
      AND (${CARRIER} = '' OR o."shippingCarrierName" ILIKE '%' || ${CARRIER} || '%')
    GROUP BY o."channelId"
    ORDER BY n DESC
    LIMIT 10`;
  return rows.map((r) => ({ channelId: r.channelId, orders: Number(r.n) }));
}

/** Cac hang van chuyen dang co don Da xu ly cua san (cung dieu kien chon gian) — de biet con hang nao chua do. */
async function printCarriers(platform: string): Promise<void> {
  if (SAVED) {
    // MOI don tao trong `RECENT_DAYS` ngay cua gian con hoat dong (moi trang thai) - de biet hang nao dong don;
    // `luu` = don co moc in o gian dang bat "Luu van don" (so tem doc duoc tu kho).
    const all = await prisma.$queryRaw<{ carrier: string | null; n: bigint; shops: bigint; saved: bigint }[]>`
      SELECT o."shippingCarrierName" AS carrier, count(*) AS n, count(DISTINCT o."channelId") AS shops,
             count(*) FILTER (WHERE c."labelArchiveEnabledAt" IS NOT NULL AND o."labelPrintedAt" IS NOT NULL) AS saved
      FROM "Order" o
      JOIN "Channel" c ON c."id" = o."channelId"
      WHERE c."channelName"::text = ${platform}
        AND c."status" = 'ACTIVE'
        AND o."createdAt" >= (now() AT TIME ZONE 'utc') - (${RECENT_DAYS}::int * interval '1 day')
      GROUP BY 1
      ORDER BY n DESC
      LIMIT 20`;
    console.log(`HANG ${platform} (${RECENT_DAYS} ngay, MOI don: so don / so gian / tem trong kho):`);
    for (const r of all) console.log(`   ${ascii(r.carrier ?? "?", 44)} = ${r.n} / ${r.shops} / ${r.saved}`);
    return;
  }
  const rows = await prisma.$queryRaw<{ carrier: string | null; n: bigint; shops: bigint }[]>`
    SELECT o."shippingCarrierName" AS carrier, count(*) AS n, count(DISTINCT o."channelId") AS shops
    FROM "Order" o
    JOIN "Channel" c ON c."id" = o."channelId"
    WHERE o."shippingStatus" IN ('PENDING', 'PROCESSED')
      AND o."shippingStatus" = 'PROCESSED'
      AND o."createdAt" >= (now() AT TIME ZONE 'utc') - (${RECENT_DAYS}::int * interval '1 day')
      AND c."channelName"::text = ${platform}
      AND c."status" = 'ACTIVE'
      AND c."apiToken" IS NOT NULL
      AND c."refreshToken" IS NOT NULL
    GROUP BY 1
    ORDER BY n DESC
    LIMIT 12`;
  console.log(
    `HANG ${platform} (${RECENT_DAYS} ngay, don Da xu ly / so gian): ` +
      (rows.map((r) => `${ascii(r.carrier ?? "?", 44)}=${r.n}/${r.shops}`).join(" | ") || "khong co")
  );
}

async function main() {
  const auto = process.argv[2] === "--auto";
  const shopName = process.argv[2];
  const platformArg = (process.argv[3] ?? "").toUpperCase();
  const take = Math.min(20, Math.max(1, Number(process.argv[4]) || 5));
  const extra = process.argv[5] === undefined ? 2 : Math.min(5, Math.max(0, Number(process.argv[5]) || 0));
  if (!shopName) {
    console.error('Cach dung: npx tsx scripts/label-shape-probe.ts "<shopName>"|--auto [SHOPEE|TIKTOK|LAZADA] [so don] [so don do them] [thu hang]');
    process.exit(1);
  }
  if (auto) {
    if (!(platformArg in GOODS_ANCHORS)) {
      console.error("Che do --auto can ten san: SHOPEE | TIKTOK | LAZADA");
      process.exit(1);
    }
    const rank = Math.min(10, Math.max(1, Number(process.argv[6]) || 1));
    await printCarriers(platformArg);
    const ranked = await rankChannels(platformArg);
    if (ranked.length < rank) {
      console.error(`Khong co gian ${platformArg} con uy quyen nao co don Da xu ly trong ${RECENT_DAYS} ngay gan day (thu hang ${rank}, co ${ranked.length} gian)`);
      process.exit(1);
    }
    // Gian khong tra duoc phieu nao (het han uy quyen, san tu choi) thi tu chuyen gian ke, toi da 4 gian.
    for (let i = rank - 1; i < Math.min(ranked.length, rank + 3); i++) {
      const channel = await prisma.channel.findUnique({ where: { id: ranked[i].channelId } });
      if (!channel) continue;
      const label = `..${channel.id.slice(-6)} (tu chon, thu hang ${i + 1}/${ranked.length}, ${ranked[i].orders} don ${SAVED ? "co tem trong kho" : "Da xu ly"} trong ${RECENT_DAYS} ngay)`;
      const got = await probeChannel(channel, label, take, extra, true);
      if (got > 0) return;
      console.log("=> gian nay khong tra duoc phieu nao, chuyen gian ke");
    }
    return;
  }
  const channel = await prisma.channel.findFirst({
    where: { shopName, ...(platformArg in ChannelName ? { channelName: platformArg as ChannelName } : {}) },
  });
  if (!channel) {
    console.error(`Khong tim thay gian "${ascii(shopName)}"${platformArg ? ` (${platformArg})` : ""}`);
    process.exit(1);
  }
  await probeChannel(channel, `"${ascii(channel.shopName)}"`, take, extra, false);
}

/** Do mot gian. Tra so tep van don lay duoc (0 = gian nay khong do duoc gi). */
async function probeChannel(channel: Channel, shopLabel: string, take: number, extra: number, recentOnly: boolean): Promise<number> {
  const adapter = getFulfillmentAdapter(channel.channelName);
  if (!adapter?.supported || !(channel.channelName in GOODS_ANCHORS)) {
    console.log(`San ${channel.channelName} chua co adapter in phieu`);
    return 0;
  }
  const platform = channel.channelName as Platform;

  // Don con in duoc phieu = Da xu ly (hang chua lay kien). Nhieu dong hang truoc: do la ca
  // bang san pham dai / tran trang can soi nhat.
  const orders: ProbeOrder[] = await prisma.order.findMany({
    where: {
      channelId: channel.id,
      ...(SAVED
        ? { labelPrintedAt: { not: null }, createdAt: { gte: new Date(Date.now() - RECENT_DAYS * 86_400_000) } }
        : {
            shippingStatus: ShippingStatus.PROCESSED,
            ...(recentOnly ? { createdAt: { gte: new Date(Date.now() - RECENT_DAYS * 86_400_000) } } : {}),
          }),
      ...(CARRIER ? { shippingCarrierName: { contains: CARRIER, mode: "insensitive" as const } } : {}),
    },
    orderBy: [{ itemCount: "desc" }, { createdAt: "desc" }],
    take,
    select: { id: true, orderCode: true, trackingCode: true, platformPackageId: true, itemCount: true, shippingCarrierName: true, labelPrintedAt: true },
  });
  console.log(
    `GIAN ${platform} ${shopLabel} - do ${orders.length} don ${SAVED ? "co tem trong kho (KHONG goi san)" : "Da xu ly"}${FAKE ? " | SAN GIA LAP (khong goi san that)" : ""}`
  );
  if (orders.length === 0) return 0;

  const rssStart = rssMb();
  let got = 0;
  let failed = 0;
  const groups = new Map<string, ZoneSample[]>();
  const extras: string[] = [];
  const extraCarriers = new Set<string>();
  let n = 0;
  let withText = 0;
  let located = 0;
  let multiPage = 0;
  for (const o of orders) {
    n += 1;
    const carrier = ascii(o.shippingCarrierName ?? "?", 14);
    const tag = `#${n} ..${o.orderCode.slice(-6)} items=${o.itemCount} ${carrier}`;
    const ref: FulfillOrderRef = { id: o.id, orderCode: o.orderCode, trackingCode: o.trackingCode, platformPackageId: o.platformPackageId };
    let pdf: Buffer | undefined;
    if (SAVED) {
      try {
        const store = getLabelStore();
        const found = store ? await loadSavedLabel(store, { id: o.id, channelId: channel.id, labelPrintedAt: o.labelPrintedAt ?? null }) : null;
        // Tep gop khong tach duoc trang (`wholeBatch`) thi bo: khong biet trang nao la cua don nay.
        if (found?.kind === "ok" && !found.wholeBatch) pdf = found.pdf;
        else console.log(`${tag} | KHO KHONG CO TEP RIENG (${found ? (found.kind === "ok" ? "tep gop khong tach duoc" : found.kind) : "chua cau hinh kho"})`);
      } catch (err) {
        console.log(`${tag} | LOI doc kho: ${errText(err)}`);
      }
      if (!pdf) {
        failed += 1;
        // Kho hay thieu tep cua don in truoc khi gian bat luu -> cho hong nhieu hon duong goi san.
        if (got === 0 && failed >= 5) break;
        continue;
      }
      got += 1;
    } else try {
      const res = await adapter.fetchLabels(channel, [ref]);
      pdf = res.pdfs.get(o.id);
      if (!pdf) {
        console.log(`${tag} | SAN KHONG TRA PHIEU:`);
        printWrapped("   ", ascii(res.failed[0]?.reason ?? "?", 330));
        failed += 1;
        // Hai don dau deu khong ra phieu → gian nay khong do duoc, khong goi san them nua.
        if (got === 0 && failed >= 2) break;
        continue;
      }
      got += 1;
      // Ma kien vua hoi duoc trong luc lay phieu — dung luon cho phan do them, khong hoi lai san.
      o.platformPackageId ??= res.discovered.get(o.id)?.packageId ?? null;
    } catch (err) {
      console.log(`${tag} | LOI lay phieu: ${errText(err)}`);
      failed += 1;
      if (got === 0 && failed >= 2) break;
      continue;
    }
    let geo: LabelGeometry;
    try {
      geo = await readLabelGeometry(pdf);
    } catch (err) {
      console.log(`${tag} | ${(pdf.length / 1024).toFixed(0)}KB KHONG DOC DUOC: ${errText(err)}`);
      continue;
    }
    const p1 = geo.pages[0];
    if (p1.textItems > 0) withText += 1;
    if (geo.pageCount > 1) multiPage += 1;
    console.log(`${tag} | ${shapeText(pdf, geo)}`);
    const sample = reportZone(platform, p1);
    if (p1.textItems > 0) reportMolds(platform, p1, o.shippingCarrierName);
    if (RENDER && p1.textItems > 0) {
      try {
        await reportRender(platform, pdf, geo, o.shippingCarrierName);
      } catch (err) {
        console.log(`   ve thu: LOI ${errText(err)}`);
      }
    }
    if (process.env.PROBE_DUMP === "1" && n === 1) dumpLayout(p1);
    if (sample) {
      located += 1;
      const key = `${carrier} ${pt(p1.width)}x${pt(p1.height)}`;
      groups.set(key, [...(groups.get(key) ?? []), sample]);
    }
    // G3: trang 2 la gi? Dong dau la ten phan loai / san pham thi la phan tran cua bang; la ma
    // van don / ten hang van chuyen thi la tem cua kien khac.
    const p2 = geo.pages[1];
    if (p2) console.log(`   p2 text=${p2.textItems} dong dau: "${ascii(p2.lines[0]?.text ?? "", 50)}"`);

    // Do them (G6 / G11 / G12): Shopee moi hang van chuyen mot don, hai san kia `extra` don dau.
    const wantExtra = !SAVED && (platform === "SHOPEE" ? !extraCarriers.has(carrier) && extraCarriers.size < extra : extras.length < extra);
    if (!wantExtra) continue;
    extraCarriers.add(carrier);
    try {
      const verdict =
        platform === "TIKTOK"
          ? await probeTikTokBare(channel, o, tag, geo)
          : platform === "LAZADA"
            ? await probeLazadaItemList(channel, o, tag, geo)
            : await probeShopeeDataInfo(channel, o, tag);
      extras.push(`${carrier}: ${verdict}`);
    } catch (err) {
      console.log(`${tag} | LOI do them: ${errText(err)}`);
      extras.push(`${carrier}: LOI ${errText(err)}`);
    }
  }

  console.log(`TOM TAT: ${orders.length} don | co lop chu ${withText} | do duoc vung ${located} | >1 trang ${multiPage}`);
  const spread = (list: number[]) => Math.max(...list) - Math.min(...list);
  for (const [key, list] of groups) {
    const tops = list.map((s) => s.top);
    const bottoms = list.map((s) => s.bottom);
    const lefts = list.map((s) => s.left);
    const rights = list.map((s) => s.right);
    // TikTok: day bang doi theo so dong hang → day cua khuon = mep muc THAP NHAT da gap.
    const fixedDims = platform === "TIKTOK" ? [tops, lefts, rights] : [tops, bottoms, lefts, rights];
    const fixed = fixedDims.every((d) => spread(d) <= FIXED_TOLERANCE);
    console.log(
      `  ${key}: ${list.length} don | top ${pt(Math.min(...tops))}..${pt(Math.max(...tops))} bottom ${pt(Math.min(...bottoms))}..${pt(Math.max(...bottoms))} ` +
        `left ${pt(Math.min(...lefts))}..${pt(Math.max(...lefts))} right ${pt(Math.min(...rights))}..${pt(Math.max(...rights))} pt`
    );
    if (!fixed) console.log("     => KHONG CO DINH giua cac don: chua dien khuon duoc, phai do tung tep hoac tach theo dau hieu khac");
    else if (list.length < 3) console.log("     => co dinh nhung moi it hon 3 don: do them truoc khi dien khuon");
    else {
      console.log(
        `     => KHUON GOI Y (nhin lai tep truoc khi dan): platform ${platform}, page ${pt(list[0].width)}x${pt(list[0].height)}, ` +
          `zone { left: ${pt(Math.max(...lefts))}, bottom: ${pt(platform === "TIKTOK" ? Math.min(...bottoms) : Math.max(...bottoms))}, ` +
          `right: ${pt(Math.min(...rights))}, top: ${pt(Math.min(...tops))} }` +
          (platform === "TIKTOK" ? " | day = mep muc thap nhat da gap, khuon that lay le day cua tem" : "")
      );
    }
  }
  const label = platform === "TIKTOK" ? "G11 tem tran" : platform === "LAZADA" ? "G6 kem danh sach mon" : "G12 tu dung tem";
  if (extra === 0) console.log(`${label}: bo qua (so don do them = 0)`);
  for (const line of extras) console.log(`${label} | ${line}`);
  console.log(`RSS ${rssMb()} MB (truoc khi doc tep dau tien: ${rssStart} MB)`);
  return got;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
