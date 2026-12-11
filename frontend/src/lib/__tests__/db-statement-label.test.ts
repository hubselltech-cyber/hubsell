// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// Nhãn dễ đọc cho câu lệnh database (thẻ HQ "Câu lệnh đọc đĩa nhiều nhất", 11/12/2026).
// Câu mẫu chép từ pg_stat_statements production 11/12 (đã là dạng $n, không có dữ liệu khách).
import assert from "node:assert/strict";
import { test } from "node:test";

import { describeStatement, firstTable } from "../db-statement-label";

test("câu đã lần ra nơi gọi → gọi đúng tên việc + nơi gọi", () => {
  assert.deepEqual(describeStatement('WITH selling AS ( SELECT DISTINCT oi."productId" AS id FROM "OrderItem" oi'), {
    title: "Cảnh báo vận hành · sắp hết hàng",
    origin: "services/ops-alerts.ts (detectStockouts)",
  });
  assert.equal(
    describeStatement('WITH lines AS MATERIALIZED ( SELECT oi."id", oi."externalId" FROM "OrderItem" oi').origin,
    "lib/cost-price.ts"
  );
  assert.equal(
    describeStatement("WITH lock AS MATERIALIZED (SELECT pg_try_advisory_xact_lock(($1 || encode(").origin,
    "pg-boss (supervise)"
  );
});

test("câu Prisma: động từ + bảng, bỏ tiền tố public", () => {
  assert.equal(describeStatement('SELECT "public"."Order"."id" FROM "public"."Order" WHERE $1').title, "Đọc · Order");
  assert.equal(describeStatement('INSERT INTO "public"."webhook_events" ("id") VALUES ($1)').title, "Thêm · webhook_events");
  assert.equal(describeStatement('UPDATE "public"."Channel" SET "x" = $1').title, "Sửa · Channel");
  assert.equal(describeStatement('DELETE FROM "public"."Notification" WHERE $1').title, "Xóa · Notification");
});

test("đếm qua câu lồng: bỏ qua `FROM (`, lấy bảng bên trong", () => {
  const sql = 'SELECT COUNT(*) AS "_count$_all" FROM (SELECT "public"."webhook_events"."source" FROM "public"."webhook_events" WHERE $1) AS "sub"';
  assert.equal(describeStatement(sql).title, "Đọc · webhook_events");
});

test("pg-boss: bảng riêng của hàng đợi không in chuỗi hex 56 ký tự; ghi nơi gọi là pg-boss", () => {
  const sql = "WITH deleted_jobs AS ( DELETE FROM pgboss.jf7f793055395996304890f5fa2ce60820a708198258bb4b03c608404 WHERE name = $1";
  assert.deepEqual(describeStatement(sql), {
    title: "Câu ghép · pgboss (bảng riêng của một hàng đợi)",
    origin: "pg-boss",
  });
  assert.equal(firstTable("SELECT * FROM pgboss.queue"), "pgboss.queue");
});

test("câu không có bảng / không nhận ra động từ vẫn ra nhãn, không ném lỗi", () => {
  assert.equal(describeStatement("SELECT $1").title, "Đọc · SELECT");
  assert.equal(describeStatement("BEGIN").title, "Lệnh · BEGIN");
  assert.equal(describeStatement("/* ghi chú */ SELECT * FROM t").title, "Đọc · t");
  assert.equal(describeStatement("").title, "Lệnh");
});
