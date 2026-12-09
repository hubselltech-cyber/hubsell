/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  annotateNotices,
  featuredSamples,
  platformSupport,
  previewPlatforms,
  printsNothing,
  sameTemplate,
  tableOnlyTemplate,
  targetOptions,
  templateOf,
  type PrintTemplate,
  type PrintTemplateState,
} from "../label-template";

/** Chạy (không cần RN): từ backend/  npx tsx --test ../hubsell-mobile/src/lib/__tests__/label-template.test.ts */

const tpl: PrintTemplate = {
  enabled: true,
  pickTable: { on: true, sku: true, variant: true, name: false, location: false },
  itemCount: true,
  express: true,
  reprint: true,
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
});

test("bật mẫu mà không chọn in gì → tờ ra y như phiếu sàn (màn phải nhắc)", () => {
  const empty: PrintTemplate = {
    ...tpl,
    pickTable: { ...tpl.pickTable, on: false },
    itemCount: false,
    express: false,
    reprint: false,
    buyerNote: false,
    sellerNote: false,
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
    [t.itemCount, t.express, t.reprint, t.buyerNote, t.sellerNote, t.printedAt, t.pickTable.location],
    Array(7).fill(false)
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
