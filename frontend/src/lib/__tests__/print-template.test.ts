// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/print-template.test.ts"
// MẪU CHÚ THÍCH TRÊN VẬN ĐƠN — phần thuần của trang /orders/print-template (09/12/2026,
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.14).
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LabelSummary, PrintTemplate, PrintTemplateState } from "../api";
import { mergeLabelSummaries } from "../print-labels-chunked";
import {
  annotateNotices,
  annotationOn,
  assignableChannels,
  availableLayouts,
  knownLayouts,
  layoutScope,
  layoutScopeSentence,
  printCarriersFor,
  writesGoodsBox,
  featuredSamples,
  platformSupport,
  previewPlatforms,
  notesPrintingOn,
  notesScope,
  tailOnlyOn,
  tailOnlyScope,
  notesSwitchOn,
  platformNotes,
  printsNothing,
  sameTemplate,
  setNotesSwitch,
  TABLE_COLUMNS,
} from "../print-template";

const T: PrintTemplate = {
  enabled: true,
  layout: "inside",
  pickTable: { on: true, sku: true, variant: true, name: false, location: false },
  itemCount: true,
  express: true,
  orderNotes: true,
  buyerNote: true,
  sellerNote: true,
  printedAt: false,
  shopMessage: "",
};

const state = (over: Partial<PrintTemplateState> = {}): PrintTemplateState => ({
  canEdit: true,
  limits: { shopMessageMax: 120, overrideMax: 20, nameMax: 40 },
  saved: true,
  fromLegacy: false,
  template: T,
  platforms: [
    { platform: "TIKTOK", ready: false, legacy: true },
    { platform: "SHOPEE", ready: true, legacy: false },
    { platform: "LAZADA", ready: false, legacy: false },
  ],
  overrides: [],
  channels: [
    { id: "s1", shopName: "Gian Shopee 1", platform: "SHOPEE", templateId: null },
    { id: "t1", shopName: "Gian TikTok", platform: "TIKTOK", templateId: null },
  ],
  samples: [
    { key: "A", title: "1 món" },
    { key: "C", title: "3 dòng" },
    { key: "K", title: "Có ghi chú dài" },
    { key: "Z", title: "Ca lạ" },
  ],
  ...over,
});

const summary = (over: Partial<LabelSummary> = {}): LabelSummary => ({
  orders: 1,
  labels: 1,
  pages: 1,
  broken: 0,
  failed: [],
  failedIds: [],
  ...over,
});

const withOverride = state({
  template: { ...T, enabled: false },
  overrides: [{ id: "o1", name: "Riêng TikTok", template: T, channelIds: ["t1"] }],
  channels: [
    { id: "s1", shopName: "Gian Shopee 1", platform: "SHOPEE", templateId: null },
    { id: "t1", shopName: "Gian TikTok", platform: "TIKTOK", templateId: "o1" },
  ],
});

test("bản nháp: so từng ô; dòng nhắn chỉ khác khoảng trắng đầu cuối thì coi như giống", () => {
  assert.equal(sameTemplate(T, { ...T, pickTable: { ...T.pickTable } }), true);
  assert.equal(sameTemplate(T, { ...T, shopMessage: "  " }), true);
  assert.equal(sameTemplate(T, { ...T, printedAt: true }), false);
  assert.equal(sameTemplate(T, { ...T, pickTable: { ...T.pickTable, location: true } }), false);
});

test("bật mà không chọn gì → nhận ra là tờ in y như phiếu sàn", () => {
  const empty: PrintTemplate = {
    ...T,
    pickTable: { ...T.pickTable, on: false },
    itemCount: false,
    express: false,
    buyerNote: false,
    sellerNote: false,
  };
  assert.equal(printsNothing(empty), true);
  assert.equal(printsNothing({ ...empty, shopMessage: "Cảm ơn" }), false);
  assert.equal(printsNothing(T), false);
});

test("dãy đơn mẫu: chỉ ca máy chủ còn có, theo thứ tự đã chọn; máy chủ đổi hết thì lấy tên của máy chủ", () => {
  assert.deepEqual(
    featuredSamples(state().samples).map((s) => s.key),
    ["A", "C", "K"]
  );
  assert.deepEqual(featuredSamples([{ key: "Z", title: "Ca lạ" }]), [{ key: "Z", label: "Ca lạ" }]);
});

test("khung xem trước chỉ hiện sàn shop đang có gian; mẫu riêng theo gian được gán; không có gian → mọi sàn", () => {
  assert.deepEqual(previewPlatforms(state()), ["SHOPEE", "TIKTOK"]);
  assert.deepEqual(previewPlatforms(state(), ["t1"]), ["TIKTOK"]);
  assert.deepEqual(previewPlatforms(state(), []), ["SHOPEE", "TIKTOK", "LAZADA"]);
  assert.deepEqual(previewPlatforms(state({ channels: [] })), ["SHOPEE", "TIKTOK", "LAZADA"]);
});

test("mức hỗ trợ từng sàn", () => {
  assert.equal(platformSupport(state(), "SHOPEE"), "full");
  assert.equal(platformSupport(state(), "TIKTOK"), "table-only");
  assert.equal(platformSupport(state(), "LAZADA"), "none");
});

test("mẫu chung tắt nhưng một gian có mẫu riêng đang bật → vẫn tính là đang in chú thích", () => {
  assert.equal(annotationOn(withOverride), true);
  assert.equal(annotationOn(state({ template: { ...T, enabled: false } })), false);
  // Mẫu riêng bật nhưng chưa gán gian nào → không in ở đâu cả.
  assert.equal(annotationOn({ ...withOverride, overrides: [{ ...withOverride.overrides[0], channelIds: [] }] }), false);
});

test("hộp chọn gian: gian đã thuộc mẫu riêng KHÁC thì ghi tên mẫu đó", () => {
  assert.deepEqual(
    assignableChannels(withOverride).map((c) => c.takenBy),
    [null, "Riêng TikTok"]
  );
  assert.deepEqual(
    assignableChannels(withOverride, "o1").map((c) => c.takenBy),
    [null, null]
  );
});

test("câu báo sau khi in: gọn một tờ, không lỗi → không nói gì; máy chủ cũ không gửi số → không nói gì", () => {
  assert.deepEqual(annotateNotices(null), []);
  assert.deepEqual(annotateNotices(summary()), []);
  assert.deepEqual(
    annotateNotices(
      summary({
        overlay: { applied: 5, missed: 0 },
        annotate: { applied: 5, missed: 0, extraSheets: 0, truncatedNotes: 1, notReady: 2 },
      })
    ),
    []
  );
});

test("câu báo sau khi in: có tờ kèm / có vận đơn chưa in được chú thích → mỗi chuyện một câu", () => {
  const notices = annotateNotices(
    summary({
      overlay: { applied: 3, missed: 2 },
      annotate: { applied: 3, missed: 2, extraSheets: 1200, truncatedNotes: 0, notReady: 0 },
    })
  );
  assert.equal(notices.length, 2);
  assert.ok(notices[0].includes("1.200 tờ kèm"));
  assert.ok(notices[1].includes("2 vận đơn chưa in được chú thích"));
});

test("in mẻ lớn: cộng số chú thích của từng phần; phần không có số (máy chủ cũ) không làm hỏng", () => {
  const merged = mergeLabelSummaries([
    summary({
      overlay: { applied: 2, missed: 1 },
      annotate: { applied: 2, missed: 1, extraSheets: 1, truncatedNotes: 0, notReady: 0 },
    }),
    summary(),
    summary({
      overlay: { applied: 4, missed: 0 },
      annotate: { applied: 4, missed: 0, extraSheets: 2, truncatedNotes: 1, notReady: 3 },
    }),
  ]);
  assert.deepEqual(merged.overlay, { applied: 6, missed: 1 });
  assert.deepEqual(merged.annotate, { applied: 6, missed: 1, extraSheets: 3, truncatedNotes: 1, notReady: 3 });
  assert.equal(mergeLabelSummaries([summary(), summary()]).overlay, undefined);
});

test("kiểu mẫu: đổi kiểu là có thay đổi chưa lưu; chỉ cho chọn kiểu mà sàn của shop in ra được", () => {
  assert.equal(sameTemplate(T, { ...T, layout: "tail" }), false);
  const s = state({
    platforms: [
      { platform: "SHOPEE", ready: true, legacy: false, layouts: ["inside", "tail", "compact"] },
      { platform: "TIKTOK", ready: true, legacy: false, layouts: ["inside"] },
      { platform: "LAZADA", ready: false, legacy: false, layouts: [] },
    ],
    channels: [
      { id: "c1", shopName: "A", platform: "TIKTOK", templateId: null },
      { id: "c2", shopName: "B", platform: "SHOPEE", templateId: null },
    ],
  });
  assert.deepEqual(availableLayouts(s), ["inside", "tail", "compact"]);
  // Mẫu riêng chỉ gán gian TikTok → chỉ có kiểu Chuẩn (không hiện ô chọn mẫu).
  assert.deepEqual(availableLayouts(s, ["c1"]), ["inside"]);
  // Máy chủ bản cũ không trả `layouts` → coi như chỉ có kiểu Chuẩn.
  assert.deepEqual(availableLayouts(state()), ["inside"]);
});

test("mẫu khuyết: chỉ hiện thẻ kiểu có sàn in được; nói rõ kiểu chỉ áp cho một phần đơn", () => {
  const s = state({
    platforms: [
      { platform: "SHOPEE", ready: true, legacy: false, layouts: ["inside", "trim1", "trim2"], layoutCarriers: { trim1: ["SPX Express"], trim2: ["SPX Express"] } },
      { platform: "TIKTOK", ready: true, legacy: false, layouts: ["inside"] },
      { platform: "LAZADA", ready: false, legacy: false, layouts: [] },
    ],
    channels: [
      { id: "c1", shopName: "A", platform: "TIKTOK", templateId: null },
      { id: "c2", shopName: "B", platform: "SHOPEE", templateId: null },
    ],
  });
  // "Chèn đuôi phiếu" / "Rút gọn" chưa sàn nào in được → không hiện thẻ (kể cả thẻ khóa).
  assert.deepEqual(knownLayouts(s), ["inside", "trim1", "trim2"]);
  assert.equal(layoutScope(s, "inside"), null);
  assert.equal(layoutScope(s, "trim1"), "Shopee giao qua SPX Express");
  // Mẫu riêng chỉ gán gian Shopee: vẫn phải nói rõ hãng.
  assert.equal(layoutScope(s, "trim2", ["c2"]), "Shopee giao qua SPX Express");
  // Sàn in được kiểu này với mọi hãng và shop chỉ có sàn đó → không cần nói thêm.
  const all = state({
    platforms: [{ platform: "SHOPEE", ready: true, legacy: false, layouts: ["inside", "trim1"], layoutCarriers: { trim1: null } }],
    channels: [{ id: "c2", shopName: "B", platform: "SHOPEE", templateId: null }],
  });
  assert.equal(layoutScope(all, "trim1"), null);
});

test("hãng in được chú thích THEO KIỂU MẪU đang chọn + câu phạm vi của kiểu có bảng sản phẩm (20/12/2026)", () => {
  const SPX = ["SPX Express", "SPX Instant"];
  const ALL = [...SPX, "Giao Hàng Nhanh"];
  const old = state({ platforms: [{ platform: "SHOPEE", ready: true, legacy: false, carriers: SPX }] });
  // Máy chủ bản cũ (không có printCarriers): mọi kiểu dùng chung danh sách `carriers`.
  assert.deepEqual(printCarriersFor(old, "SHOPEE", "trim1"), SPX);
  assert.equal(printCarriersFor(old, "TIKTOK", "inside"), null);
  const s = state({
    platforms: [{ platform: "SHOPEE", ready: true, legacy: false, carriers: SPX, printCarriers: { inside: SPX, tail: SPX, compact: ALL, trim1: ALL, trim2: ALL } }],
  });
  assert.deepEqual(printCarriersFor(s, "SHOPEE", "inside"), SPX);
  assert.deepEqual(printCarriersFor(s, "SHOPEE", "trim1"), ALL);
  assert.equal(writesGoodsBox("trim1") && writesGoodsBox("trim2") && writesGoodsBox("compact"), true);
  assert.equal(writesGoodsBox("inside") || writesGoodsBox("tail"), false);
  // Kiểu có bảng: đơn của hãng khác vẫn in bảng; Chèn đuôi phiếu: đơn khác in theo mẫu Chuẩn.
  assert.equal(
    layoutScopeSentence(["Thêm ô ghi chú", "Ô ghi chú lớn"], "Shopee giao qua SPX Express", true),
    "Mẫu Thêm ô ghi chú, Ô ghi chú lớn hiện in đúng kiểu với đơn Shopee giao qua SPX Express. Đơn của hãng khác vẫn in bảng sản phẩm vào ô hàng hóa; ghi chú nằm cùng ô đó hoặc ở đuôi tem."
  );
  assert.equal(
    layoutScopeSentence(["Chèn đuôi phiếu"], "Shopee giao qua SPX Express", false),
    "Mẫu Chèn đuôi phiếu hiện áp dụng cho đơn Shopee giao qua SPX Express. Đơn khác in theo mẫu Chuẩn."
  );
});

test("công tắc In ghi chú của đơn: bật là bật cả hai loại ghi chú; tắt chỉ tắt công tắc; đổi là có thay đổi chưa lưu", () => {
  assert.equal(notesSwitchOn(T), true);
  const off = setNotesSwitch(T, false);
  assert.equal(off.orderNotes, false);
  assert.equal(notesSwitchOn(off), false);
  assert.equal(sameTemplate(T, off), false);
  // Bản lưu từ app cũ đã bỏ cả hai loại ghi chú → công tắc hiện là tắt; gạt bật thì cả hai loại bật lại.
  const fromApp: PrintTemplate = { ...T, buyerNote: false, sellerNote: false };
  assert.equal(notesSwitchOn(fromApp), false);
  assert.deepEqual(setNotesSwitch(fromApp, true), T);
  // Bật tùy chỉnh mà chỉ còn công tắc ghi chú → tờ in vẫn khác phiếu sàn.
  const onlyNotes: PrintTemplate = { ...T, pickTable: { ...T.pickTable, on: false }, itemCount: false, express: false };
  assert.equal(printsNothing(onlyNotes), false);
  assert.equal(printsNothing(setNotesSwitch(onlyNotes, false)), true);
});

test("mẫu chỉ in ghi chú áp cho đơn nào: theo sàn shop đang có + hãng máy chủ báo; chưa sàn nào có → null", () => {
  const shopee = { platform: "SHOPEE" as const, ready: true, legacy: false, notes: { carriers: ["SPX Express", "SPX Express - Trong Ngày"] } };
  const tiktok = { platform: "TIKTOK" as const, ready: true, legacy: false, notes: null };
  const s = state({ platforms: [tiktok, shopee] });
  assert.deepEqual(platformNotes(s, "SHOPEE"), { carriers: ["SPX Express", "SPX Express - Trong Ngày"] });
  assert.equal(platformNotes(s, "TIKTOK"), null);
  assert.equal(notesScope(s), "Shopee giao qua SPX Express, SPX Express - Trong Ngày");
  // Mẫu riêng chỉ gán gian TikTok → chưa áp cho gian nào của mẫu đó.
  assert.equal(notesScope(s, ["t1"]), null);
  // Máy chủ cũ không gửi `notes` → coi như chưa có.
  assert.equal(notesScope(state()), null);
  // Không giới hạn hãng → chỉ nêu tên sàn.
  assert.equal(notesScope(state({ platforms: [{ ...shopee, notes: { carriers: null } }] })), "Shopee");
});

test("mẫu Chuẩn giữ nguyên ô hàng hóa của sàn (Shopee): sàn nào, bản nháp nào rơi vào luật chỉ in ở đuôi", () => {
  const shopee = { platform: "SHOPEE" as const, ready: true, legacy: false, tailOnlyInside: true, layouts: ["inside", "trim1", "trim2"] as PrintTemplate["layout"][] };
  const tiktok = { platform: "TIKTOK" as const, ready: true, legacy: false, tailOnlyInside: false, layouts: ["inside", "trim1", "trim2"] as PrintTemplate["layout"][] };
  const s = state({ platforms: [tiktok, shopee] });
  assert.equal(tailOnlyScope(s), "Shopee");
  // Mẫu riêng chỉ gán gian TikTok → không nhắc Shopee.
  assert.equal(tailOnlyScope(s, ["t1"]), null);
  // Máy chủ cũ không gửi cờ → coi như không có.
  assert.equal(tailOnlyScope(state()), null);
  assert.equal(tailOnlyOn(s, "SHOPEE", { ...T, layout: "inside" }), true);
  assert.equal(tailOnlyOn(s, "TIKTOK", { ...T, layout: "inside" }), false);
  // Mẫu khuyết sàn in được → không thuộc luật; kiểu sàn chưa in được (về Chuẩn) → thuộc luật.
  assert.equal(tailOnlyOn(s, "SHOPEE", { ...T, layout: "trim1" }), false);
  // Kiểu có bảng sản phẩm mà sàn chưa có chỗ riêng (Rút gọn): vẫn in bảng vào ô hàng hóa → KHÔNG thuộc luật (20/12).
  assert.equal(tailOnlyOn(s, "SHOPEE", { ...T, layout: "compact" }), false);
  // Chèn đuôi phiếu giữ ô hàng hóa của sàn: sàn chưa in được thì về Chuẩn → thuộc luật.
  assert.equal(tailOnlyOn(s, "SHOPEE", { ...T, layout: "tail" }), true);
});

test("lối vào ở hộp In: tùy chỉnh tắt mà còn in ghi chú của đơn → vẫn nhận ra là đang in ghi chú", () => {
  const off = { ...T, enabled: false };
  assert.equal(notesPrintingOn(state({ template: off })), true);
  assert.equal(notesPrintingOn(state({ template: setNotesSwitch(off, false) })), false);
});

test("cột của bảng: thứ tự trên màn đúng bằng thứ tự in — tên → phân loại → SKU (anh Trung 17/12/2026)", () => {
  assert.deepEqual(TABLE_COLUMNS.map((c) => c.key), ["name", "itemSku", "variant", "sku", "location"]);
});
