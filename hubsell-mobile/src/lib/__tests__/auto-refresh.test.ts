/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_REFRESH_FRESH_MS,
  AUTO_REFRESH_INTERVAL_MS,
  createInFlightGate,
  shouldAutoReload,
  type AutoRefreshSignal,
} from "../auto-refresh";

const T0 = 1_800_000_000_000;
const base = { inView: true, appActive: true, lastLoadAt: T0 };

test("màn đang ẩn không bao giờ tải lại — kể cả số đã rất cũ", () => {
  for (const signal of ["focus", "shown", "foreground", "tick"] as AutoRefreshSignal[]) {
    assert.equal(shouldAutoReload({ ...base, signal, inView: false, now: T0 + 3_600_000 }), false, signal);
  }
});

test("app đang nằm nền không tải lại", () => {
  for (const signal of ["focus", "shown", "foreground", "tick"] as AutoRefreshSignal[]) {
    assert.equal(shouldAutoReload({ ...base, signal, appActive: false, now: T0 + 3_600_000 }), false, signal);
  }
});

test("khách quay lại màn (đổi tab rồi về) luôn tải — dù vừa tải 1 giây trước", () => {
  assert.equal(shouldAutoReload({ ...base, signal: "focus", now: T0 + 1_000 }), true);
  assert.equal(shouldAutoReload({ ...base, signal: "focus", now: T0 }), true);
});

test("app quay lại / hẹn giờ / vuốt sang trang: số còn tươi thì bỏ qua, đủ cũ mới tải", () => {
  for (const signal of ["shown", "foreground", "tick"] as AutoRefreshSignal[]) {
    assert.equal(shouldAutoReload({ ...base, signal, now: T0 }), false, `${signal} +0`);
    assert.equal(shouldAutoReload({ ...base, signal, now: T0 + AUTO_REFRESH_FRESH_MS - 1 }), false, `${signal} sát mốc`);
    assert.equal(shouldAutoReload({ ...base, signal, now: T0 + AUTO_REFRESH_FRESH_MS }), true, `${signal} đúng mốc`);
    assert.equal(shouldAutoReload({ ...base, signal, now: T0 + 10 * 60_000 }), true, `${signal} 10 phút`);
  }
});

test("đồng hồ máy bị chỉnh lùi (now < lastLoadAt) → coi như còn tươi, không tải dồn", () => {
  assert.equal(shouldAutoReload({ ...base, signal: "tick", now: T0 - 5_000 }), false);
  // quay lại màn vẫn tải — không kẹt vì đồng hồ
  assert.equal(shouldAutoReload({ ...base, signal: "focus", now: T0 - 5_000 }), true);
});

test("mốc chưa từng tải (0) → tín hiệu nào cũng tải", () => {
  assert.equal(shouldAutoReload({ ...base, lastLoadAt: 0, signal: "tick", now: T0 }), true);
});

test("freshMs truyền vào thay số mặc định", () => {
  assert.equal(shouldAutoReload({ ...base, signal: "tick", now: T0 + 5_000, freshMs: 5_000 }), true);
  assert.equal(shouldAutoReload({ ...base, signal: "tick", now: T0 + 4_999, freshMs: 5_000 }), false);
});

/**
 * Ca thật 14/12 trên production: app nằm nền 10 phút rồi quay lại → "active" + nhịp hẹn giờ bị dồn +
 * "active" lần hai (hộp khóa sinh trắc đóng) nổ trong cùng một giây. Bản cũ: 3 lượt tải cho MỖI màn đã mở.
 */
test("ba tín hiệu dồn cùng một giây khi app quay lại → đúng MỘT lượt tải", () => {
  let lastLoadAt = T0;
  let loads = 0;
  const fire = (signal: AutoRefreshSignal, now: number) => {
    if (!shouldAutoReload({ inView: true, appActive: true, lastLoadAt, now, signal })) return;
    lastLoadAt = now;
    loads++;
  };
  const back = T0 + 10 * 60_000;
  fire("foreground", back);
  fire("tick", back + 40);
  fire("foreground", back + 900);
  assert.equal(loads, 1);
  // Nhịp kế (60 giây sau) tải bình thường — số không đứng yên.
  fire("tick", back + AUTO_REFRESH_INTERVAL_MS);
  assert.equal(loads, 2);
});

test("ba trang Trang chủ dựng sẵn: chỉ trang đang hiện tải theo nhịp", () => {
  const now = T0 + 5 * 60_000;
  const pages = [true, false, false].map((inView) =>
    shouldAutoReload({ inView, appActive: true, lastLoadAt: T0, now, signal: "tick" })
  );
  assert.deepEqual(pages, [true, false, false]);
});

test("nhịp 60 giây luôn qua được cửa 30 giây — màn đang nhìn không bao giờ bị bỏ hai nhịp liền", () => {
  assert.ok(AUTO_REFRESH_INTERVAL_MS >= AUTO_REFRESH_FRESH_MS);
  let lastLoadAt = T0;
  let skippedInRow = 0;
  let worst = 0;
  // app quay lại lệch pha 10 giây trước mỗi nhịp → nhịp ngay sau bị bỏ, nhịp kế phải qua
  for (let t = T0 + 50_000, i = 0; i < 20; i++, t += AUTO_REFRESH_INTERVAL_MS) {
    if (i === 3) lastLoadAt = t - 10_000;
    if (shouldAutoReload({ inView: true, appActive: true, lastLoadAt, now: t, signal: "tick" })) {
      lastLoadAt = t;
      skippedInRow = 0;
    } else {
      skippedInRow++;
      worst = Math.max(worst, skippedInRow);
    }
  }
  assert.ok(worst <= 1, `bỏ liền ${worst} nhịp`);
});

/** Lời hứa điều khiển tay: test tự quyết lúc "request" xong. */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const settle = () => new Promise<void>((r) => setImmediate(r));

test("createInFlightGate: lượt trước còn chạy thì bỏ lượt mới; xong rồi thì lượt sau chạy NGAY", async () => {
  let now = T0;
  const gate = createInFlightGate(AUTO_REFRESH_FRESH_MS, () => now);
  const a = deferred();
  let runs = 0;
  const task = (d: { promise: Promise<void> }) => () => {
    runs++;
    return d.promise;
  };
  assert.equal(gate.run(task(a)), true);
  now += 300; // "active" lần hai + nhịp hẹn giờ bị dồn
  assert.equal(gate.run(task(a)), false);
  assert.equal(gate.run(task(a)), false);
  assert.equal(runs, 1);
  a.resolve();
  await settle();
  now += 1_000; // khách trả tiền xong quay lại 1 giây sau — không bị chặn theo thời gian
  const b = deferred();
  assert.equal(gate.run(task(b)), true);
  assert.equal(runs, 2);
  b.resolve();
  await settle();
});

test("createInFlightGate: lượt trước LỖI cũng gỡ cờ, không ném lỗi ra ngoài", async () => {
  let now = T0;
  const gate = createInFlightGate(AUTO_REFRESH_FRESH_MS, () => now);
  const a = deferred();
  assert.equal(gate.run(() => a.promise), true);
  a.reject(new Error("mất mạng"));
  await settle();
  now += 10;
  const b = deferred();
  assert.equal(gate.run(() => b.promise), true);
  b.resolve();
  await settle();
});

test("createInFlightGate: request TREO không khóa mãi — quá hạn thì lượt mới chạy, lượt cũ về muộn không gỡ cờ lượt mới", async () => {
  let now = T0;
  const gate = createInFlightGate(AUTO_REFRESH_FRESH_MS, () => now);
  const hung = deferred();
  assert.equal(gate.run(() => hung.promise), true);
  now = T0 + AUTO_REFRESH_FRESH_MS - 1;
  assert.equal(gate.run(() => hung.promise), false, "còn trong hạn tin");
  now = T0 + AUTO_REFRESH_FRESH_MS;
  const fresh = deferred();
  assert.equal(gate.run(() => fresh.promise), true, "quá hạn → cho chạy");
  hung.resolve(); // lượt treo giờ mới về
  await settle();
  now += 100;
  assert.equal(gate.run(() => fresh.promise), false, "lượt mới vẫn đang chạy → vẫn chặn");
  fresh.resolve();
  await settle();
  assert.equal(gate.run(() => Promise.resolve()), true);
});
