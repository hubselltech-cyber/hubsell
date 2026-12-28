// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// Luật thử lại của tầng cache (React Query) — phần thuần (28/12/2026, tầng C của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md).
import assert from "node:assert/strict";
import { test } from "node:test";

import { BUSY_MAX_WAIT_MS, isServerBusy, queryRetryDelay, shouldRetryQuery } from "../query-retry";

/** Cùng hình dạng với ApiError của lib/api (status, code, retryAfterMs). */
const apiError = (status: number, code?: string, retryAfterMs?: number) =>
  Object.assign(new Error("x"), { status, ...(code ? { code } : {}), ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
const busy = (retryAfterMs?: number) => apiError(503, "SERVER_BUSY", retryAfterMs);

test("4xx không thử lại (401 hết phiên, 403 không quyền, 409 chưa có kênh); status 0 = mất mạng cũng vậy, như trước", () => {
  for (const status of [0, 400, 401, 403, 404, 409, 429]) assert.equal(shouldRetryQuery(0, apiError(status)), false, String(status));
});

test("5xx thường và lỗi không mang status: 3 lần, giãn 1s → 2s → 4s (luật cũ, giữ nguyên)", () => {
  for (const err of [apiError(500), apiError(502), apiError(503, "NO_AI_KEY"), new Error("mạng")]) {
    assert.deepEqual([0, 1, 2, 3].map((n) => shouldRetryQuery(n, err)), [true, true, true, false]);
    assert.deepEqual([0, 1, 2, 3].map((n) => queryRetryDelay(n, err)), [1000, 2000, 4000, 4000]);
  }
});

test("máy chủ bận có chủ đích (503 + SERVER_BUSY): thử lại ĐÚNG MỘT lần", () => {
  assert.equal(isServerBusy(busy(5000)), true);
  assert.equal(isServerBusy(apiError(503, "NO_AI_KEY")), false);
  assert.equal(isServerBusy(apiError(500, "SERVER_BUSY")), false);
  assert.deepEqual([0, 1, 2].map((n) => shouldRetryQuery(n, busy(5000))), [true, false, false]);
});

test("chờ đúng khoảng máy chủ bảo (Retry-After), cộng tối đa 1 giây ngẫu nhiên", () => {
  assert.equal(queryRetryDelay(0, busy(5000), () => 0), 5000);
  assert.equal(queryRetryDelay(0, busy(5000), () => 0.999), 5999);
  assert.equal(queryRetryDelay(0, busy(10_000), () => 0.5), 10_500);
  // Không có Retry-After: 5 giây. Quá ngắn: nâng lên 1 giây.
  assert.equal(queryRetryDelay(0, busy(), () => 0), 5000);
  assert.equal(queryRetryDelay(0, busy(200), () => 0), 1000);
});

test("máy chủ bảo chờ hơn mức trần (rào danh sách lớn 30 giây): không tự thử lại, để màn tự hẹn", () => {
  assert.equal(shouldRetryQuery(0, busy(30_000)), false);
  assert.equal(shouldRetryQuery(0, busy(BUSY_MAX_WAIT_MS)), true);
});

test("lỗi lạ (null, chuỗi) không làm hỏng luật: coi như lỗi mạng", () => {
  assert.equal(shouldRetryQuery(0, null), true);
  assert.equal(shouldRetryQuery(3, "x"), false);
  assert.equal(queryRetryDelay(1, undefined), 2000);
});
