// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// BÁN TẠI QUẦY — phân biệt máy quét với người gõ (lát 1b, 03/12/2026): quét khi con trỏ đang ở ô số lượng / ô tiền
// thì mã phải vào giỏ; người gõ số tiền rồi Enter thì KHÔNG được coi là mã quét.
import assert from "node:assert/strict";
import { test } from "node:test";

import { hasNonAsciiCode, SCAN_EMPTY, SCAN_IDLE_MS, scanIdle, scanStep, type ScanState } from "../pos-scan";

/** Gõ một chuỗi, mỗi phím cách nhau `gap` ms, bắt đầu ở `t0`; trả trạng thái + thời điểm phím cuối. */
function type(text: string, gap: number, t0 = 1000, from: ScanState = SCAN_EMPTY) {
  let state = from;
  let at = t0;
  const started: number[] = [];
  [...text].forEach((key, i) => {
    at = t0 + i * gap;
    const step = scanStep(state, { key, modified: false, at });
    assert.equal(step.scanned, null);
    if (step.started) started.push(i);
    state = step.state;
  });
  return { state, at, started };
}

test("máy quét: 13 số cách nhau 8 ms rồi Enter → ra mã", () => {
  const { state, at, started } = type("8930000000017", 8);
  assert.deepEqual(started, [0]);
  const end = scanStep(state, { key: "Enter", modified: false, at: at + 8 });
  assert.equal(end.scanned, "8930000000017");
  assert.deepEqual(end.state, SCAN_EMPTY);
});

test("máy quét kết thúc bằng Tab, có Shift xen giữa cho chữ hoa", () => {
  let { state, at } = type("AO", 10);
  state = scanStep(state, { key: "Shift", modified: false, at: at + 3 }).state;
  ({ state, at } = type("-DEN-M", 10, at + 10, state));
  assert.equal(scanStep(state, { key: "Tab", modified: false, at: at + 10 }).scanned, "AO-DEN-M");
});

test("người gõ số tiền 6 chữ số rồi Enter (120 ms mỗi phím) → KHÔNG phải mã quét", () => {
  const { state, at, started } = type("200000", 120);
  // mỗi phím cách nhau quá ngưỡng im lặng → phím nào cũng mở một lượt mới
  assert.equal(started.length, 6);
  assert.equal(scanStep(state, { key: "Enter", modified: false, at: at + 120 }).scanned, null);
});

test("người gõ nhanh 60 ms mỗi phím (trong ngưỡng im lặng, nhưng trung bình chậm hơn máy quét) → không phải mã", () => {
  const { state, at } = type("123456789", 60);
  assert.equal(state.chars, "123456789");
  assert.equal(scanStep(state, { key: "Enter", modified: false, at: at + 60 }).scanned, null);
});

test("chuỗi nhanh nhưng ngắn hơn 6 ký tự → không phải mã", () => {
  const { state, at } = type("12345", 5);
  assert.equal(scanStep(state, { key: "Enter", modified: false, at: at + 5 }).scanned, null);
});

test("quét xong để lâu mới Enter → không tính (Enter đó là của người)", () => {
  const { state, at } = type("8930000000017", 8);
  assert.equal(scanStep(state, { key: "Enter", modified: false, at: at + SCAN_IDLE_MS + 1 }).scanned, null);
});

test("Backspace / mũi tên / phím tắt có Ctrl cắt lượt đang gom", () => {
  const { state, at } = type("8930000", 8);
  assert.deepEqual(scanStep(state, { key: "Backspace", modified: false, at: at + 8 }).state, SCAN_EMPTY);
  assert.deepEqual(scanStep(state, { key: "ArrowLeft", modified: false, at: at + 8 }).state, SCAN_EMPTY);
  assert.deepEqual(scanStep(state, { key: "v", modified: true, at: at + 8 }).state, SCAN_EMPTY);
});

test("máy quét không gửi Enter: im lặng sau chuỗi nhanh → ra mã; chuỗi chậm thì không", () => {
  assert.equal(scanIdle(type("8930000000017", 8).state).scanned, "8930000000017");
  assert.equal(scanIdle(type("123456789", 60).state).scanned, null);
  assert.equal(scanIdle(SCAN_EMPTY).scanned, null);
});

test("hai lượt quét liền nhau không dính vào nhau", () => {
  const first = type("8930000000017", 8);
  const end = scanStep(first.state, { key: "Enter", modified: false, at: first.at + 8 });
  const second = type("8930000000024", 8, first.at + 300, end.state);
  assert.equal(scanStep(second.state, { key: "Enter", modified: false, at: second.at + 8 }).scanned, "8930000000024");
});

test("mã có ký tự ngoài ASCII (bộ gõ tiếng Việt biến đổi) được nhận ra", () => {
  assert.equal(hasNonAsciiCode("AO-DEN-M"), false);
  assert.equal(hasNonAsciiCode("ÂO-ĐEN"), true);
  assert.equal(hasNonAsciiCode("8930000000017"), false);
});
