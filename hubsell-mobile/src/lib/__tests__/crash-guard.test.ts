/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCrash, guardKey, guardPlan, parseGuardCount } from "../crash-guard";
import {
  REPORT_DAILY_MAX,
  REPORT_MAX,
  REPORT_PREFIX,
  REPORT_REPEAT_MS,
  buildCrashReport,
  crashFingerprint,
  parseSentLog,
  pruneSentLog,
  shouldSend,
} from "../crash-report-text";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/crash-guard.test.ts
 *
 * Bộ ngắt vòng lặp văng + soạn báo cáo lỗi (02/12/2026): app của một khách tự tắt
 * mỗi lần mở Trang chủ. Hai luật không được vỡ: dữ liệu rác trên máy KHÔNG bao giờ
 * làm đóng trang của khách lành, và một lỗi lặp không bắn hàng loạt báo cáo về HQ.
 */

test("số đếm rác trên máy coi là 0 — không vì dữ liệu hỏng mà đóng trang", () => {
  for (const raw of [null, "", "abc", "-1", "1.5", "NaN", "99999", "{}"]) {
    assert.equal(parseGuardCount(raw), 0, String(raw));
  }
  assert.equal(parseGuardCount("0"), 0);
  assert.equal(parseGuardCount("1"), 1);
  assert.equal(parseGuardCount("2"), 2);
});

test("0 lần = dựng thường · 1 lần = chỉ dựng khi lật tới · 2 lần liền = đóng tạm", () => {
  assert.equal(guardPlan(0), "mount");
  assert.equal(guardPlan(1), "lazy");
  assert.equal(guardPlan(2), "blocked");
  assert.equal(guardPlan(7), "blocked");
});

test("khóa lưu hợp lệ với SecureStore (chỉ chữ, số, . - _)", () => {
  for (const page of ["overview", "finance", "ads"]) {
    assert.match(guardKey(page), /^[\w.-]+$/);
  }
});

test("câu báo chỉ nêu trang có số đếm; không trang nào thì không báo", () => {
  assert.equal(
    describeCrash([
      { label: "Tổng quan", count: 0 },
      { label: "Tài chính", count: 0 },
    ]),
    null
  );
  const msg = describeCrash([
    { label: "Tổng quan", count: 0 },
    { label: "Tài chính", count: 2 },
    { label: "Quảng cáo", count: 1 },
  ]);
  assert.ok(msg);
  assert.ok(!msg.includes("Tổng quan"));
  assert.ok(msg.includes("Tài chính (2 lần liền)"));
  assert.ok(msg.includes("Quảng cáo (1 lần liền)"));
});

test("báo cáo: dòng đầu có nhãn tự động + chỗ lỗi, không vượt trần máy chủ", () => {
  const text = buildCrashReport({
    where: "Trang chủ · Tài chính",
    name: "TypeError",
    message: "Cannot read property 'toFixed' of null",
    stack: Array.from({ length: 40 }, (_, i) => `    at fn${i} (index.bundle:${i}:1)`).join("\n"),
    componentStack: "\n    in BreakdownTile\n    in FinancePage\n    in PageGuard",
    device: "Bản app 1.6.0 (bản gốc) · ios 26.1 · iPhone 14 Pro",
  });
  const lines = text.split("\n");
  assert.equal(lines[0], `${REPORT_PREFIX} Trang chủ · Tài chính`);
  assert.ok(text.includes("TypeError: Cannot read property 'toFixed' of null"));
  assert.ok(text.includes("in BreakdownTile"));
  assert.ok(text.includes("at fn0"));
  assert.ok(!text.includes("at fn12"), "ngăn xếp chỉ giữ 12 dòng đầu");
  assert.ok(text.length <= REPORT_MAX);

  const web = buildCrashReport({
    where: "x",
    message: "m",
    stack: "at FinancePage (http://localhost:8081/node_modules/expo-router/entry.bundle?platform=web&dev=true:177339:30)",
    device: "d",
  });
  assert.ok(web.includes("at FinancePage :177339:30"), "địa chỉ gói mã rút còn dòng:cột");
  assert.ok(!web.includes("http://"));

  const huge = buildCrashReport({ where: "x", message: "m".repeat(5000), device: "d" });
  assert.ok(huge.length <= REPORT_MAX);
  assert.ok(huge.length >= 5, "máy chủ đòi tối thiểu 5 ký tự");
});

test("dấu vân: số trong câu lỗi không tách một lỗi thành nhiều báo cáo", () => {
  assert.equal(
    crashFingerprint("Trang chủ · Quảng cáo", "index 3 out of range 86"),
    crashFingerprint("Trang chủ · Quảng cáo", "index 7 out of range 57")
  );
  assert.notEqual(crashFingerprint("a", "lỗi"), crashFingerprint("b", "lỗi"));
});

test("chống dội: cùng lỗi 24 giờ một lần, mỗi máy tối đa 3 báo cáo một ngày", () => {
  const now = 1_800_000_000_000;
  assert.equal(shouldSend({}, "a", now), true);
  assert.equal(shouldSend({ a: now - 1000 }, "a", now), false);
  assert.equal(shouldSend({ a: now - REPORT_REPEAT_MS - 1 }, "a", now), true, "quá 24 giờ thì gửi lại");
  const full = Object.fromEntries(Array.from({ length: REPORT_DAILY_MAX }, (_, i) => [`k${i}`, now - 1000]));
  assert.equal(shouldSend(full, "moi", now), false, "chạm trần trong ngày");
  assert.deepEqual(pruneSentLog({ cu: now - REPORT_REPEAT_MS - 1, moi: now - 5 }, now), { moi: now - 5 });
});

test("sổ đã gửi hỏng trên máy thì coi là sổ trống", () => {
  assert.deepEqual(parseSentLog(null), {});
  assert.deepEqual(parseSentLog("không phải json"), {});
  assert.deepEqual(parseSentLog("[1,2]"), {});
  assert.deepEqual(parseSentLog('{"a":1,"b":"x","c":null}'), { a: 1 });
});
