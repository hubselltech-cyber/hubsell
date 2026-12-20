/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  annotateNotices,
  availableLayouts,
  featuredSamples,
  knownLayouts,
  layoutScope,
  layoutScopeNotes,
  printCarriersFor,
  writesGoodsBox,
  notesScope,
  notesSwitchOn,
  platformSupport,
  previewPlatforms,
  printsNothing,
  sameTemplate,
  setNotesSwitch,
  tableOnlyTemplate,
  tailOnlyOn,
  tailOnlyScope,
  targetOptions,
  templateOf,
  type PrintTemplate,
  type PrintTemplateState,
  TABLE_COLUMNS,
} from "../label-template";

/** Chạy (không cần RN): từ backend/  npx tsx --test ../hubsell-mobile/src/lib/__tests__/label-template.test.ts */

const tpl: PrintTemplate = {
  enabled: true,
  layout: "inside",
  orderNotes: true,
  pickTable: { on: true, sku: true, variant: true, name: false, location: false },
  itemCount: true,
  express: true,
  buyerNote: true,
  sellerNote: true,
  printedAt: false,
  shopMessage: "",
};

const LABELS = { TIKTOK: "TikTok", SHOPEE: "Shopee", LAZADA: "Lazada" };

const state = (over: Partial<PrintTemplateState> = {}): PrintTemplateState => ({
  canEdit: true,
  limits: { shopMessageMax: 120, overrideMax: 20, nameMax: 40 },
  saved: true,
  fromLegacy: false,
  template: tpl,
  platforms: [
    { platform: "TIKTOK", ready: false, legacy: true },
    { platform: "SHOPEE", ready: true, legacy: false },
    { platform: "LAZADA", ready: false, legacy: false },
  ],
  overrides: [],
  channels: [
    { id: "c1", shopName: "Gian A", platform: "TIKTOK", templateId: null },
    { id: "c2", shopName: "Gian B", platform: "SHOPEE", templateId: null },
  ],
  samples: [
    { key: "A", title: "1 dòng" },
    { key: "C", title: "3 dòng" },
    { key: "F", title: "45 dòng" },
    { key: "Z", title: "ca chỉ dùng cho test máy chủ" },
  ],
  ...over,
});

test("so bản nháp để bật nút Lưu: khoảng trắng đầu cuối của dòng nhắn không tính là thay đổi", () => {
  assert.equal(sameTemplate(tpl, { ...tpl, shopMessage: "  " }), true);
  assert.equal(sameTemplate(tpl, { ...tpl, shopMessage: "Hàng dễ vỡ" }), false);
  assert.equal(sameTemplate(tpl, { ...tpl, pickTable: { ...tpl.pickTable, location: true } }), false);
  assert.equal(sameTemplate(tpl, { ...tpl, buyerNote: false }), false);
  assert.equal(sameTemplate(tpl, { ...tpl, layout: "tail" }), false);
  assert.equal(sameTemplate(tpl, { ...tpl, orderNotes: false }), false);
});

/** Ba sàn như máy chủ production trả 10/12/2026: Shopee đủ năm kiểu (bốn kiểu sau chỉ đơn SPX), TikTok hai mẫu khuyết (J&T). */
const SPX = ["SPX Express", "SPX Express - Trong Ngày"];
const real = (over: Partial<PrintTemplateState> = {}) =>
  state({
    platforms: [
      {
        platform: "SHOPEE",
        ready: true,
        legacy: false,
        carriers: SPX,
        layouts: ["inside", "tail", "compact", "trim1", "trim2"],
        layoutCarriers: { tail: SPX, compact: SPX, trim1: SPX, trim2: SPX },
        notes: { carriers: SPX },
        tailOnlyInside: true,
      },
      {
        platform: "TIKTOK",
        ready: true,
        legacy: false,
        carriers: null,
        layouts: ["inside", "trim1", "trim2"],
        layoutCarriers: { trim1: ["J&T Express"], trim2: ["J&T Express"] },
        notes: null,
      },
      { platform: "LAZADA", ready: false, legacy: false, layouts: [] },
    ],
    ...over,
  });

test("công tắc In ghi chú của đơn: bật là bật cả hai loại; bản lưu cũ đã bỏ cả hai loại thì coi là tắt", () => {
  assert.equal(notesSwitchOn(tpl), true);
  assert.equal(notesSwitchOn({ ...tpl, buyerNote: false, sellerNote: false }), false);
  assert.equal(notesSwitchOn({ ...tpl, orderNotes: false }), false);
  const on = setNotesSwitch({ ...tpl, orderNotes: false, buyerNote: false, sellerNote: false }, true);
  assert.deepEqual([on.orderNotes, on.buyerNote, on.sellerNote], [true, true, true]);
  const off = setNotesSwitch(tpl, false);
  // Tắt chỉ hạ công tắc, không đụng hai ô cũ (app bản cũ còn đọc).
  assert.deepEqual([off.orderNotes, off.buyerNote, off.sellerNote], [false, true, true]);
  // Chỉ còn ghi chú của đơn cũng là "có in gì đó".
  const onlyNotes = { ...tpl, pickTable: { ...tpl.pickTable, on: false }, itemCount: false, express: false };
  assert.equal(printsNothing(onlyNotes), false);
  assert.equal(printsNothing(setNotesSwitch(onlyNotes, false)), true);
});

test("thẻ mẫu phiếu: chỉ hiện kiểu có sàn in được, chỉ cho chọn kiểu sàn của shop in được", () => {
  // Máy chủ cũ không trả `layouts` → chỉ còn Chuẩn (màn ẩn cả mục Mẫu phiếu).
  assert.deepEqual(availableLayouts(state()), ["inside"]);
  assert.deepEqual(knownLayouts(state()), ["inside"]);
  assert.deepEqual(availableLayouts(real()), ["inside", "tail", "compact", "trim1", "trim2"]);
  // Mẫu riêng chỉ gán gian TikTok: đuôi phiếu / rút gọn vẫn HIỆN thẻ (Shopee in được) nhưng không chọn được.
  assert.deepEqual(availableLayouts(real(), ["c1"]), ["inside", "trim1", "trim2"]);
  assert.deepEqual(knownLayouts(real()), ["inside", "tail", "compact", "trim1", "trim2"]);
});

test("câu phạm vi của kiểu mẫu: nói rõ sàn + hãng, gom các kiểu cùng phạm vi vào một câu", () => {
  const s = real();
  assert.equal(layoutScope(s, "inside"), null);
  assert.equal(layoutScope(s, "tail"), "Shopee giao qua SPX Express, SPX Express - Trong Ngày");
  assert.equal(
    layoutScope(s, "trim1"),
    "Shopee giao qua SPX Express, SPX Express - Trong Ngày; TikTok giao qua J&T Express"
  );
  // Kiểu có bảng sản phẩm (Rút gọn, hai mẫu ô ghi chú) tách câu riêng: đơn của hãng khác VẪN in bảng vào ô hàng hóa
  // (20/12/2026 — khách báo đơn hỏa tốc và hãng khác in nguyên phiếu sàn), chỉ Chèn đuôi phiếu mới "in theo mẫu Chuẩn".
  assert.deepEqual(layoutScopeNotes(s, availableLayouts(s)), [
    "Mẫu Chèn đuôi phiếu hiện áp dụng cho đơn Shopee giao qua SPX Express, SPX Express - Trong Ngày. Đơn khác in theo mẫu Chuẩn.",
    "Mẫu Rút gọn hiện in đúng kiểu với đơn Shopee giao qua SPX Express, SPX Express - Trong Ngày. Đơn của hãng khác vẫn in bảng sản phẩm vào ô hàng hóa; ghi chú nằm cùng ô đó hoặc ở đuôi tem.",
    "Mẫu Thêm ô ghi chú, Ô ghi chú lớn hiện in đúng kiểu với đơn Shopee giao qua SPX Express, SPX Express - Trong Ngày; TikTok giao qua J&T Express. Đơn của hãng khác vẫn in bảng sản phẩm vào ô hàng hóa; ghi chú nằm cùng ô đó hoặc ở đuôi tem.",
  ]);
  assert.deepEqual(layoutScopeNotes(state(), ["inside"]), []);
});

test("hãng in được chú thích THEO KIỂU MẪU đang chọn: máy chủ mới trả printCarriers, máy chủ cũ thì dùng carriers", () => {
  const ALL = [...SPX, "Giao Hàng Nhanh"];
  const s = real();
  // Máy chủ bản cũ (không có printCarriers): mọi kiểu dùng chung danh sách `carriers`.
  assert.deepEqual(printCarriersFor(s, "SHOPEE", "inside"), SPX);
  assert.deepEqual(printCarriersFor(s, "SHOPEE", "trim1"), SPX);
  assert.equal(printCarriersFor(s, "TIKTOK", "trim1"), null);
  const next = real();
  next.platforms[0] = { ...next.platforms[0], printCarriers: { inside: SPX, tail: SPX, compact: ALL, trim1: ALL, trim2: ALL } };
  assert.deepEqual(printCarriersFor(next, "SHOPEE", "inside"), SPX);
  assert.deepEqual(printCarriersFor(next, "SHOPEE", "trim1"), ALL);
  assert.deepEqual(printCarriersFor(next, "SHOPEE", "compact"), ALL);
  assert.equal(writesGoodsBox("trim2") && writesGoodsBox("compact") && !writesGoodsBox("tail") && !writesGoodsBox("inside"), true);
});

test("mẫu chỉ in ghi chú + mẫu Chuẩn giữ nguyên ô hàng hóa: chỉ sàn máy chủ báo", () => {
  const s = real();
  assert.equal(notesScope(s), "Shopee giao qua SPX Express, SPX Express - Trong Ngày");
  assert.equal(notesScope(s, ["c1"]), null);
  assert.equal(notesScope(state()), null);
  assert.equal(tailOnlyScope(s), "Shopee");
  assert.equal(tailOnlyScope(s, ["c1"]), null);
  assert.equal(tailOnlyOn(s, "SHOPEE", tpl), true);
  // Kiểu khác đã bật trên sàn thì không thuộc luật; TikTok không có luật này.
  assert.equal(tailOnlyOn(s, "SHOPEE", { ...tpl, layout: "tail" }), false);
  assert.equal(tailOnlyOn(s, "TIKTOK", tpl), false);
  // Kiểu sàn chưa in được → in theo Chuẩn → thuộc luật.
  const noTail = real();
  noTail.platforms[0] = { ...noTail.platforms[0], layouts: ["inside", "trim1", "trim2"] };
  assert.equal(tailOnlyOn(noTail, "SHOPEE", { ...tpl, layout: "tail" }), true);
});

test("bật mẫu mà không chọn in gì → tờ ra y như phiếu sàn (màn phải nhắc)", () => {
  const empty: PrintTemplate = {
    ...tpl,
    pickTable: { ...tpl.pickTable, on: false },
    itemCount: false,
    express: false,
    orderNotes: false,
  };
  assert.equal(printsNothing(empty), true);
  assert.equal(printsNothing({ ...empty, shopMessage: "Cảm ơn" }), false);
  assert.equal(printsNothing(tpl), false);
});

test("dãy đơn mẫu: chỉ lấy ca máy chủ còn có, theo đúng thứ tự của màn", () => {
  assert.deepEqual(
    featuredSamples(state().samples).map((s) => s.key),
    ["A", "C", "F"]
  );
  // Máy chủ đổi hết khóa → dùng tạm tên của máy chủ, không để dãy trống.
  assert.deepEqual(featuredSamples([{ key: "X1", title: "Đơn thử" }]), [{ key: "X1", label: "Đơn thử" }]);
});

test("sàn trên khung xem trước: chỉ sàn shop đang có gian; mẫu riêng thì theo gian được gán", () => {
  assert.deepEqual(previewPlatforms(state()), ["SHOPEE", "TIKTOK"]);
  assert.deepEqual(previewPlatforms(state(), ["c1"]), ["TIKTOK"]);
  // Chưa nối gian nào / mẫu riêng chưa gán gian → mọi sàn máy chủ biết.
  assert.deepEqual(previewPlatforms(state({ channels: [] })), ["SHOPEE", "TIKTOK", "LAZADA"]);
  assert.deepEqual(previewPlatforms(state(), []), ["SHOPEE", "TIKTOK", "LAZADA"]);
});

test("sàn in được tới đâu: đủ ô · chỉ bảng + dòng nhắn · chưa in được", () => {
  const s = state();
  assert.equal(platformSupport(s, "SHOPEE"), "full");
  assert.equal(platformSupport(s, "TIKTOK"), "table-only");
  assert.equal(platformSupport(s, "LAZADA"), "none");
});

test("sàn chỉ in được bảng: xem trước bỏ các ô chưa in được, giữ bảng + dòng nhắn + công tắc", () => {
  const t = tableOnlyTemplate({ ...tpl, shopMessage: "Cảm ơn", pickTable: { ...tpl.pickTable, location: true } });
  assert.deepEqual(
    [t.itemCount, t.express, t.buyerNote, t.sellerNote, t.printedAt, t.pickTable.location],
    Array(6).fill(false)
  );
  assert.equal(t.enabled, true);
  assert.equal(t.pickTable.sku, true);
  assert.equal(t.shopMessage, "Cảm ơn");
});

test("mẫu đang chỉnh: chưa có mẫu riêng thì không hiện dãy chọn", () => {
  assert.deepEqual(targetOptions(state(), LABELS), []);
});

test("mẫu đang chỉnh: mẫu chung + từng mẫu riêng, ghi rõ sàn · gian đang dùng", () => {
  const riêng = { ...tpl, shopMessage: "Hàng dễ vỡ" };
  const s = state({
    overrides: [
      { id: "o1", name: "Hàng dễ vỡ", template: riêng, channelIds: ["c2"] },
      { id: "o2", name: "Chưa gán", template: tpl, channelIds: [] },
    ],
    channels: [
      { id: "c1", shopName: "Gian A", platform: "TIKTOK", templateId: null },
      { id: "c2", shopName: "Gian B", platform: "SHOPEE", templateId: "o1" },
    ],
  });
  assert.deepEqual(targetOptions(s, LABELS), [
    { key: "default", title: "Mẫu chung", detail: "1 gian còn lại" },
    { key: "o1", title: "Hàng dễ vỡ", detail: "Shopee · Gian B" },
    { key: "o2", title: "Chưa gán", detail: "Chưa gán gian nào" },
  ]);
  assert.equal(templateOf(s, "o1"), riêng);
  assert.equal(templateOf(s, "default"), tpl);
  // Mẫu riêng vừa bị xóa trên web trong lúc app đang mở → về mẫu chung, không văng.
  assert.equal(templateOf(s, "da-xoa"), tpl);
});

test("câu báo sau in: in gọn thì không nói gì; có tờ kèm / vận đơn chưa chú thích mới báo", () => {
  assert.deepEqual(annotateNotices(null), []);
  assert.deepEqual(annotateNotices({ overlay: { missed: 0 }, annotate: { extraSheets: 0 } }), []);
  const both = annotateNotices({ overlay: { missed: 1200 }, annotate: { extraSheets: 2 } });
  assert.equal(both.length, 2);
  assert.match(both[0], /in thêm 2 tờ kèm/);
  assert.match(both[1], /^1\.200 vận đơn chưa in được chú thích/);
  // Máy chủ cũ không trả hai mục này.
  assert.deepEqual(annotateNotices({}), []);
});

test("cột của bảng: thứ tự trên màn đúng bằng thứ tự in — tên → phân loại → SKU (anh Trung 17/12/2026)", () => {
  assert.deepEqual(TABLE_COLUMNS.map((c) => c.key), ["name", "itemSku", "variant", "sku", "location"]);
});
