// Chạy: từ `backend/` → `npx tsx --test ../hubsell-mobile/src/lib/__tests__/pack-video-manual.test.ts`
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildManualClip,
  manualClipShouldCut,
  normalizeTypedCode,
  priorVideoAt,
  typedCodeProblem,
  type TemOrder,
} from "../pack-video-manual";

const order = (patch: Partial<TemOrder> = {}): TemOrder => ({
  orderId: "o1",
  orderCode: "2612224ABCDEFG",
  channelPlatform: "SHOPEE",
  shopName: "Gian thử",
  items: [],
  hasReturn: true,
  hasPackVideo: false,
  hasUnboxVideo: false,
  trackingCode: "SPXVN0612345678A",
  returnTrackingCode: "SPXVN0699999999R",
  matchedBy: "ORDER_CODE",
  ...patch,
});

test("chuẩn hóa mã gõ tay: bỏ khoảng trắng, viết hoa, cắt ở 64 ký tự", () => {
  assert.equal(normalizeTypedCode("  spxvn 0612 345678a \n"), "SPXVN0612345678A");
  assert.equal(normalizeTypedCode("a".repeat(80)).length, 64);
  assert.equal(normalizeTypedCode("   "), "");
});

test("mã rỗng / quá ngắn thì báo, mã thường thì không", () => {
  assert.ok(typedCodeProblem(""));
  assert.ok(typedCodeProblem("AB1"));
  assert.equal(typedCodeProblem("AB12"), null);
  assert.equal(typedCodeProblem("2612224ABCDEFG"), null);
  assert.equal(typedCodeProblem("GHN-25A1_BX/9"), null);
});

test("mã bị bộ gõ tiếng Việt đổi thành chữ có dấu thì báo gõ lại", () => {
  assert.match(typedCodeProblem(normalizeTypedCode("25a1bxá")) ?? "", /có dấu/);
  assert.match(typedCodeProblem("GHNĐ12345") ?? "", /có dấu/);
});

test("không khớp đơn: lưu đúng mã đã gõ, in một dòng không gọi tên loại mã", () => {
  const clip = buildManualClip("khongcodon123", null);
  assert.deepEqual(clip, {
    uploadCode: "KHONGCODON123",
    lines: ["Mã: KHONGCODON123"],
    known: ["KHONGCODON123"],
    orderId: null,
  });
});

test("gõ MÃ ĐƠN HÀNG: video lưu + in mã vận đơn thật của đơn", () => {
  const clip = buildManualClip("2612224abcdefg", order());
  assert.equal(clip.uploadCode, "SPXVN0612345678A");
  assert.deepEqual(clip.lines, ["Mã vận đơn: SPXVN0612345678A", "Mã đơn hàng: 2612224ABCDEFG"]);
  assert.deepEqual(clip.known, ["2612224ABCDEFG", "SPXVN0612345678A", "SPXVN0699999999R"]);
  assert.equal(clip.orderId, "o1");
});

test("gõ mã đơn hàng mà đơn CHƯA có mã vận đơn: lưu dưới mã đã gõ, chỉ in dòng mã đơn hàng", () => {
  const clip = buildManualClip("2612224ABCDEFG", order({ trackingCode: null, returnTrackingCode: null }));
  assert.equal(clip.uploadCode, "2612224ABCDEFG");
  assert.deepEqual(clip.lines, ["Mã đơn hàng: 2612224ABCDEFG"]);
  assert.deepEqual(clip.known, ["2612224ABCDEFG"]);
});

test("gõ mã YÊU CẦU TRẢ HÀNG: cũng lưu + in mã vận đơn thật", () => {
  const clip = buildManualClip("2612220RQ0001XY", order({ matchedBy: "RETURN_REQUEST" }));
  assert.equal(clip.uploadCode, "SPXVN0612345678A");
  assert.deepEqual(clip.lines, ["Mã vận đơn: SPXVN0612345678A", "Mã đơn hàng: 2612224ABCDEFG"]);
  assert.ok(clip.known.includes("2612220RQ0001XY"));
});

test("gõ mã vận đơn chiều HOÀN: giữ đúng mã đã gõ như lúc camera đọc tem", () => {
  const clip = buildManualClip("SPXVN0699999999R", order({ matchedBy: "RETURN_TRACKING" }));
  assert.equal(clip.uploadCode, "SPXVN0699999999R");
  assert.deepEqual(clip.lines, ["Mã vận đơn: SPXVN0699999999R", "Mã đơn hàng: 2612224ABCDEFG"]);
  // Tem chiều đi còn dán trên kiện: camera thấy thì không được cắt video.
  assert.ok(clip.known.includes("SPXVN0612345678A"));
});

test("máy chủ bản CŨ (không gửi matchedBy / mã vận đơn): coi mã đã gõ là mã vận đơn", () => {
  const old = order({ matchedBy: undefined, trackingCode: undefined, returnTrackingCode: undefined });
  const clip = buildManualClip("SPXVN0612345678A", old);
  assert.equal(clip.uploadCode, "SPXVN0612345678A");
  assert.deepEqual(clip.lines, ["Mã vận đơn: SPXVN0612345678A", "Mã đơn hàng: 2612224ABCDEFG"]);
});

test("mã in ra không dài quá 30 ký tự (phần gốc cắt dòng ở 44)", () => {
  const long = "A".repeat(50);
  const clip = buildManualClip(long, null);
  assert.equal(clip.uploadCode, long);
  assert.equal(clip.lines[0], `Mã: ${"A".repeat(30)}`);
});

test("đang quay nhập tay: chỉ cắt khi mã camera thấy tra ra ĐƠN KHÁC", () => {
  assert.equal(manualClipShouldCut("o1", null), false); // mã lạ, không ra đơn → thuộc kiện đang quay
  assert.equal(manualClipShouldCut("o1", { orderId: "o1" }), false); // tem của chính đơn này
  assert.equal(manualClipShouldCut("o1", { orderId: "o2" }), true);
  assert.equal(manualClipShouldCut(null, { orderId: "o2" }), true); // video chưa khớp đơn, gặp tem của một đơn thật
  assert.equal(manualClipShouldCut(null, null), false);
});

// ---------- tem đã có video từ lượt quay trước (26/12/2026) ----------

test("priorVideoAt: lấy đúng loại đang quay", () => {
  const recorded = { pack: "2026-12-20T03:00:00.000Z", unbox: null };
  assert.equal(priorVideoAt(recorded, "PACK"), "2026-12-20T03:00:00.000Z");
  assert.equal(priorVideoAt(recorded, "UNBOX"), null);
  assert.equal(priorVideoAt({ pack: null, unbox: "2026-12-21T03:00:00.000Z" }, "UNBOX"), "2026-12-21T03:00:00.000Z");
});

test("priorVideoAt: máy chủ bản cũ không gửi `recorded` → coi như chưa có video", () => {
  assert.equal(priorVideoAt(undefined, "PACK"), null);
  assert.equal(priorVideoAt(null, "UNBOX"), null);
  assert.equal(priorVideoAt({ pack: "", unbox: null }, "PACK"), null);
});
