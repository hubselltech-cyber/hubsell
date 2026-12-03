// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// Phân trang bảng số liệu — phần thuần (03/12/2026): cắt trang, mức dòng mỗi trang, khi nào bày chân bảng.
import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizePageSize, pagerNeeded, sliceForPage } from "../paging";

const rows = Array.from({ length: 44 }, (_, i) => i + 1);

test("sliceForPage: 44 dòng, 20 dòng/trang → 3 trang 20 / 20 / 4, không trùng không sót", () => {
  const p1 = sliceForPage(rows, 1, 20);
  const p2 = sliceForPage(rows, 2, 20);
  const p3 = sliceForPage(rows, 3, 20);
  assert.deepEqual([p1.rows.length, p2.rows.length, p3.rows.length], [20, 20, 4]);
  assert.deepEqual([p1.pageCount, p1.page, p3.page], [3, 1, 3]);
  assert.deepEqual([...p1.rows, ...p2.rows, ...p3.rows], rows);
});

test("sliceForPage: trang vượt cuối kéo về trang cuối; trang 0 / âm / NaN về trang 1", () => {
  assert.deepEqual(sliceForPage(rows, 9, 20).page, 3);
  assert.deepEqual(sliceForPage(rows, 9, 20).rows, rows.slice(40));
  assert.equal(sliceForPage(rows, 0, 20).page, 1);
  assert.equal(sliceForPage(rows, -4, 20).page, 1);
  assert.equal(sliceForPage(rows, Number.NaN, 20).page, 1);
});

test("sliceForPage: danh sách rỗng vẫn là trang 1/1; vừa khít số dòng không dư trang trống", () => {
  assert.deepEqual(sliceForPage([], 3, 20), { rows: [], page: 1, pageCount: 1 });
  assert.equal(sliceForPage(rows.slice(0, 40), 1, 20).pageCount, 2);
  assert.equal(sliceForPage(rows, 1, 100).pageCount, 1);
});

test("normalizePageSize: chỉ nhận 20 / 50 / 100, còn lại về 20", () => {
  assert.equal(normalizePageSize("50"), 50);
  assert.equal(normalizePageSize(100), 100);
  for (const bad of [null, undefined, "", "abc", "7", 0, 1000, "20.5"]) assert.equal(normalizePageSize(bad), 20);
});

test("pagerNeeded: bảng không quá 20 dòng thì không bày chân bảng; chạm trần đếm thì luôn bày", () => {
  assert.equal(pagerNeeded(0), false);
  assert.equal(pagerNeeded(20), false);
  assert.equal(pagerNeeded(21), true);
  assert.equal(pagerNeeded(5, true), true);
});
