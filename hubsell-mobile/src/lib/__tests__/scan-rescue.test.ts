/// <reference types="node" />
// Chạy (từ thư mục hubsell-mobile):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// Quét mã không ra đơn: chờ Hubsell hỏi lại sàn rồi tra lại — phần thuần (lát 4b 29/12/2026).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RESCUE_DEFAULT_POLL_MS,
  RESCUE_MAX_POLL_MS,
  RESCUE_MIN_POLL_MS,
  RescueAborted,
  RescueTimedOut,
  rescueWaitMs,
  waitForRescue,
} from "../scan-rescue";

/** Cùng hình dạng với ApiError (status, body). */
const apiError = (status: number, body?: Record<string, unknown>) => Object.assign(new Error("x"), { status, body });
const pending = (retryAfterMs?: number) => apiError(404, { error: "đang hỏi", pending: true, retryAfterMs });
const notFound = () => apiError(404, { error: "không có", pending: false });

test("rescueWaitMs: chỉ 404 kèm pending: true mới là 'hãy chờ'", () => {
  assert.equal(rescueWaitMs(pending(5000)), 5000);
  assert.equal(rescueWaitMs(notFound()), null);
  assert.equal(rescueWaitMs(apiError(404)), null); // máy chủ bản cũ: không có thân pending
  assert.equal(rescueWaitMs(apiError(409, { pending: true })), null);
  assert.equal(rescueWaitMs(apiError(503, { pending: true })), null);
  assert.equal(rescueWaitMs(new Error("mất mạng")), null);
  assert.equal(rescueWaitMs(null), null);
});

test("rescueWaitMs: nhịp chờ bị kẹp trong khoảng an toàn, thiếu thì dùng mặc định", () => {
  assert.equal(rescueWaitMs(pending()), RESCUE_DEFAULT_POLL_MS);
  assert.equal(rescueWaitMs(pending(0)), RESCUE_DEFAULT_POLL_MS);
  assert.equal(rescueWaitMs(pending(10)), RESCUE_MIN_POLL_MS);
  assert.equal(rescueWaitMs(pending(10 * 60_000)), RESCUE_MAX_POLL_MS);
});

/** Đồng hồ giả: sleep chỉ đẩy đồng hồ, ghi lại từng lượt ngủ. */
function clock() {
  let t = 1_000_000;
  const slept: number[] = [];
  return {
    now: () => t,
    slept,
    sleep: async (ms: number) => {
      slept.push(ms);
      t += ms;
    },
  };
}

test("waitForRescue: còn pending thì chờ tiếp theo nhịp máy chủ bảo, ra đơn thì trả về", async () => {
  const c = clock();
  const answers: (() => unknown)[] = [
    () => {
      throw pending(3000);
    },
    () => {
      throw pending(7000);
    },
    () => ({ order: "DON-1" }),
  ];
  let calls = 0;
  const res = await waitForRescue({
    recheck: async () => answers[calls++]() as { order: string },
    firstWaitMs: 5000,
    sleep: c.sleep,
    now: c.now,
  });
  assert.deepEqual(res, { order: "DON-1" });
  assert.equal(calls, 3);
  assert.deepEqual(c.slept, [5000, 3000, 7000]);
});

test("waitForRescue: máy chủ trả lời dứt khoát thì ném ĐÚNG lỗi đó (nơi gọi in câu của máy chủ), không hỏi nữa", async () => {
  const c = clock();
  const final = notFound();
  let calls = 0;
  await assert.rejects(
    waitForRescue({
      recheck: async () => {
        calls++;
        throw final;
      },
      firstWaitMs: 5000,
      sleep: c.sleep,
      now: c.now,
    }),
    (err) => err === final
  );
  assert.equal(calls, 1);
});

test("waitForRescue: lỗi mạng giữa chừng cũng dừng (không lặp vô hạn)", async () => {
  const c = clock();
  const net = apiError(0);
  await assert.rejects(
    waitForRescue({ recheck: async () => Promise.reject(net), firstWaitMs: 5000, sleep: c.sleep, now: c.now }),
    (err) => err === net
  );
});

test("waitForRescue: người dùng quét mã khác / rời màn thì dừng, không gọi máy chủ thêm", async () => {
  const c = clock();
  let gone = false;
  let calls = 0;
  await assert.rejects(
    waitForRescue({
      recheck: async () => {
        calls++;
        gone = true; // rời màn ngay trong lúc lượt hỏi lại đang bay
        throw pending(5000);
      },
      firstWaitMs: 5000,
      sleep: c.sleep,
      now: c.now,
      aborted: () => gone,
    }),
    RescueAborted
  );
  assert.equal(calls, 1);

  // Rời màn trong lúc đang ngủ: không gọi lượt nào.
  let calls2 = 0;
  await assert.rejects(
    waitForRescue({
      recheck: async () => {
        calls2++;
        return 1;
      },
      firstWaitMs: 5000,
      sleep: c.sleep,
      now: c.now,
      aborted: () => true,
    }),
    RescueAborted
  );
  assert.equal(calls2, 0);
});

test("waitForRescue: máy chủ báo chờ mãi thì máy khách tự dừng ở lưới đỡ", async () => {
  const c = clock();
  let calls = 0;
  await assert.rejects(
    waitForRescue({
      recheck: async () => {
        calls++;
        throw pending(5000);
      },
      firstWaitMs: 5000,
      sleep: c.sleep,
      now: c.now,
      maxWaitMs: 20_000,
    }),
    RescueTimedOut
  );
  // 5 giây đầu + ba lượt 5 giây là chạm 20 giây: lượt thứ tư không được hẹn tiếp.
  assert.equal(calls, 4);
  assert.ok(c.slept.reduce((a, b) => a + b, 0) <= 20_000);
});
