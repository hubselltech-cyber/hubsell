// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/mark-printed.test.ts"
// GHI DẤU "ĐÃ IN" CHO CHẮC (13/12/2026): lệnh ghi dấu rớt giữa đường (502 / mất mạng) không được làm đơn đã in
// nằm lại ở "Chưa in phiếu" — thử lại, nhớ lại để ghi bù, và không bao giờ ném lỗi ra nơi gọi.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  flushPendingMarks,
  isRetryableMarkError,
  loadPendingMarks,
  MARK_CHUNK,
  MARK_RETRY_DELAYS_MS,
  markPrintedReliably,
  PENDING_MARK_MAX_AGE_MS,
  pendingMarkKey,
  type MarkDeps,
} from "../mark-printed";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

class HttpError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`);
  }
}

function makeDeps(send: MarkDeps["send"], over: Partial<MarkDeps> = {}) {
  const waits: number[] = [];
  const storage = memoryStorage();
  let clock = 1_000_000;
  const deps: MarkDeps = {
    send,
    wait: async (ms) => {
      waits.push(ms);
      clock += ms;
    },
    now: () => clock,
    storage,
    storageKey: pendingMarkKey("u1"),
    ...over,
  };
  return { deps, waits, storage, tick: (ms: number) => (clock += ms) };
}

const ids = (n: number, prefix = "o") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

test("lượt thuận: gửi một lần, không nghỉ, không để lại gì trong chỗ nhớ", async () => {
  const calls: string[][] = [];
  const { deps, waits, storage } = makeDeps(async (chunk) => {
    calls.push(chunk);
    return { markedPrinted: chunk.length };
  });
  const r = await markPrintedReliably(ids(300), deps);
  assert.deepEqual(r, { markedPrinted: 300, failedIds: [], error: null });
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
  assert.equal(storage.data.size, 0);
});

test("ca sáng 13/12: lệnh đầu không tới máy chủ (status 0) → thử lại là ghi được, khách không phải in lại", async () => {
  let n = 0;
  const { deps, waits, storage } = makeDeps(async (chunk) => {
    n += 1;
    if (n === 1) throw new HttpError(0);
    return { markedPrinted: chunk.length };
  });
  const r = await markPrintedReliably(ids(300), deps);
  assert.equal(r.markedPrinted, 300);
  assert.deepEqual(r.failedIds, []);
  assert.deepEqual(waits, [MARK_RETRY_DELAYS_MS[0]]);
  assert.equal(storage.data.size, 0);
});

test("502 / 503 / TypeError thô đều được thử lại; 400 / 401 / 403 thì không", () => {
  for (const s of [0, 408, 429, 500, 502, 503, 504]) assert.equal(isRetryableMarkError(new HttpError(s)), true, String(s));
  for (const s of [400, 401, 403, 404]) assert.equal(isRetryableMarkError(new HttpError(s)), false, String(s));
  assert.equal(isRetryableMarkError(new TypeError("Failed to fetch")), true);
});

test("máy chủ lỗi suốt: thử đủ số lần rồi TRẢ danh sách (không ném), đơn vẫn nằm trong chỗ nhớ", async () => {
  let n = 0;
  const { deps, waits } = makeDeps(async () => {
    n += 1;
    throw new HttpError(502);
  });
  const r = await markPrintedReliably(ids(5), deps);
  assert.equal(n, MARK_RETRY_DELAYS_MS.length + 1);
  assert.deepEqual(waits, MARK_RETRY_DELAYS_MS);
  assert.equal(r.markedPrinted, 0);
  assert.deepEqual(r.failedIds, ids(5));
  assert.ok(r.error instanceof HttpError);
  assert.deepEqual(loadPendingMarks(deps), ids(5));
});

test("lỗi không đáng thử lại (401): dừng ngay, vẫn nhớ để ghi bù sau khi đăng nhập lại", async () => {
  let n = 0;
  const { deps, waits } = makeDeps(async () => {
    n += 1;
    throw new HttpError(401);
  });
  const r = await markPrintedReliably(ids(3), deps);
  assert.equal(n, 1);
  assert.deepEqual(waits, []);
  assert.deepEqual(r.failedIds, ids(3));
  assert.deepEqual(loadPendingMarks(deps), ids(3));
});

test(`mẻ lớn hơn ${MARK_CHUNK} đơn được cắt lệnh; phần nào xong thì phần đó rời chỗ nhớ`, async () => {
  const calls: number[] = [];
  const { deps } = makeDeps(async (chunk) => {
    calls.push(chunk.length);
    if (chunk[0] === `o${MARK_CHUNK}`) throw new HttpError(400);
    return { markedPrinted: chunk.length };
  });
  const r = await markPrintedReliably(ids(MARK_CHUNK + 50), deps);
  assert.deepEqual(calls, [MARK_CHUNK, 50]);
  assert.equal(r.markedPrinted, MARK_CHUNK);
  assert.equal(r.failedIds.length, 50);
  assert.equal(loadPendingMarks(deps).length, 50);
});

test("đóng tab giữa chừng: lệnh chưa trả lời thì đơn đã nằm sẵn trong chỗ nhớ, lần mở trang sau ghi bù", async () => {
  const hold: { release: () => void } = { release: () => undefined };
  const first = makeDeps(
    () =>
      new Promise((resolve) => {
        hold.release = () => resolve({ markedPrinted: 0 });
      })
  );
  void markPrintedReliably(ids(4), first.deps); // không chờ — coi như tab bị đóng
  await Promise.resolve();
  assert.deepEqual(loadPendingMarks(first.deps), ids(4));

  // Tab mới: cùng kho nhớ, hàm gửi khác.
  const sent: string[][] = [];
  const second = makeDeps(
    async (chunk) => {
      sent.push(chunk);
      return { markedPrinted: chunk.length };
    },
    { storage: first.storage }
  );
  const r = await flushPendingMarks(second.deps);
  assert.equal(r.markedPrinted, 4);
  assert.deepEqual(sent, [ids(4)]);
  assert.deepEqual(loadPendingMarks(second.deps), []);
  hold.release();
});

test("không có gì chờ thì ghi bù KHÔNG gọi máy chủ", async () => {
  let n = 0;
  const { deps } = makeDeps(async () => {
    n += 1;
    return { markedPrinted: 0 };
  });
  const r = await flushPendingMarks(deps);
  assert.equal(n, 0);
  assert.equal(r.markedPrinted, 0);
});

test("việc để dành quá 24 giờ bị bỏ; dữ liệu hỏng trong chỗ nhớ không làm chết lượt in", async () => {
  const failing = makeDeps(async () => {
    throw new HttpError(503);
  });
  await markPrintedReliably(ids(2), failing.deps);
  assert.equal(loadPendingMarks(failing.deps).length, 2);
  failing.tick(PENDING_MARK_MAX_AGE_MS + 1);
  assert.deepEqual(loadPendingMarks(failing.deps), []);

  const broken = makeDeps(async (chunk) => ({ markedPrinted: chunk.length }));
  broken.storage.setItem(pendingMarkKey("u1"), "{không phải json");
  const r = await markPrintedReliably(ids(2), broken.deps);
  assert.equal(r.markedPrinted, 2);
});

test("không có localStorage (ẩn danh) vẫn gửi + thử lại được; mỗi tài khoản một khóa nhớ", async () => {
  let n = 0;
  const { deps } = makeDeps(
    async (chunk) => {
      n += 1;
      if (n === 1) throw new TypeError("Failed to fetch");
      return { markedPrinted: chunk.length };
    },
    { storage: null }
  );
  const r = await markPrintedReliably(ids(2), deps);
  assert.equal(r.markedPrinted, 2);
  assert.notEqual(pendingMarkKey("a"), pendingMarkKey("b"));
});

test("đơn trùng trong danh sách chỉ gửi một lần", async () => {
  const sent: string[][] = [];
  const { deps } = makeDeps(async (chunk) => {
    sent.push(chunk);
    return { markedPrinted: chunk.length };
  });
  await markPrintedReliably(["a", "a", "b"], deps);
  assert.deepEqual(sent, [["a", "b"]]);
});
