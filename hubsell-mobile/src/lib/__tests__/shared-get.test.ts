/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSharedGet, SHARED_GET_WINDOW_MS } from "../shared-get";

/** Đồng hồ giả + request giả điều khiển tay. */
function setup() {
  let t = 1_800_000_000_000;
  const shared = createSharedGet(undefined, () => t);
  const calls: { ok: (v: unknown) => void; fail: (e: unknown) => void }[] = [];
  const run = () => new Promise<unknown>((ok, fail) => calls.push({ ok, fail }));
  return { shared, calls, run, tick: (ms: number) => (t += ms) };
}

test("hai màn xin cùng một số cùng lúc → một request, cùng câu trả lời", async () => {
  const { shared, calls, run } = setup();
  const a = shared.get("k", run);
  const b = shared.get("k", run);
  assert.equal(calls.length, 1);
  calls[0].ok({ n: 1 });
  assert.deepEqual(await Promise.all([a, b]), [{ n: 1 }, { n: 1 }]);
});

test("khác tham số / khác phiên → request riêng", () => {
  const { shared, calls, run } = setup();
  shared.get("phien1 /a?from=1", run);
  shared.get("phien1 /a?from=2", run);
  shared.get("phien2 /a?from=1", run);
  assert.equal(calls.length, 3);
});

test("trang thứ hai dựng trễ hơn câu trả lời → vẫn một request; hết cửa sổ thì hỏi máy chủ lại", async () => {
  const { shared, calls, run, tick } = setup();
  const a = shared.get("k", run);
  calls[0].ok(1);
  await a;
  tick(500);
  assert.equal(await shared.get("k", run), 1);
  assert.equal(calls.length, 1);
  tick(SHARED_GET_WINDOW_MS - 500);
  shared.get("k", run);
  assert.equal(calls.length, 2);
});

test("đồng hồ máy chỉnh lùi → không giữ số cũ", async () => {
  const { shared, calls, run, tick } = setup();
  const a = shared.get("k", run);
  calls[0].ok(1);
  await a;
  tick(-3_600_000);
  shared.get("k", run);
  assert.equal(calls.length, 2);
});

test("lượt đang treo quá cửa sổ → kéo xuống thử lại ra request mới", () => {
  const { shared, calls, run, tick } = setup();
  shared.get("k", run);
  tick(SHARED_GET_WINDOW_MS - 1);
  shared.get("k", run);
  assert.equal(calls.length, 1);
  tick(1);
  shared.get("k", run);
  assert.equal(calls.length, 2);
});

test("app vừa ghi → không dùng chung với lượt đọc trước khi ghi, dù đang chạy hay vừa xong", async () => {
  const { shared, calls, run } = setup();
  const a = shared.get("k", run);
  shared.forgetAll();
  const b = shared.get("k", run);
  assert.equal(calls.length, 2);
  calls[0].ok(1);
  calls[1].ok(2);
  assert.deepEqual(await Promise.all([a, b]), [1, 2]);
  shared.forgetAll();
  shared.get("k", run);
  assert.equal(calls.length, 3);
});

test("lỗi tới cả hai nơi xin, và lượt sau thử lại được", async () => {
  const { shared, calls, run } = setup();
  const a = shared.get("k", run);
  const b = shared.get("k", run);
  calls[0].fail(new Error("mất mạng"));
  await assert.rejects(a, /mất mạng/);
  await assert.rejects(b, /mất mạng/);
  shared.get("k", run);
  assert.equal(calls.length, 2);
});

test("lượt cũ lỗi muộn không xóa lượt mới hơn cùng khóa", async () => {
  const { shared, calls, run, tick } = setup();
  const old = shared.get("k", run);
  tick(SHARED_GET_WINDOW_MS);
  shared.get("k", run);
  calls[0].fail(new Error("treo rồi đứt"));
  await assert.rejects(old);
  shared.get("k", run);
  assert.equal(calls.length, 2);
});
