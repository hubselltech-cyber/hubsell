/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAMAGE_REASONS,
  RETURN_BULK_ACTIONS,
  RETURN_BULK_MAX,
  pruneSelection,
  returnBulkReport,
  returnBulkStatusOf,
  selectAllIds,
  selectAllState,
  selectableIds,
  selectionTotals,
  toggleSelected,
} from "../return-bulk";

/** Chạy (không cần RN): từ backend/  npx tsx --test ../hubsell-mobile/src/lib/__tests__/return-bulk.test.ts */

const row = (id: string, returnStatus = "RECEIVED", qty: number[] = [1]) => ({
  id,
  returnStatus,
  items: qty.map((quantity) => ({ quantity })),
});

// ───────── danh sách nào có ô tích ─────────

test("ô tích chỉ có khi lọc đúng Đã nhận · chờ nhập kho hoặc Hàng hỏng · chờ khiếu nại", () => {
  assert.equal(returnBulkStatusOf("SCANNED", "RECEIVED"), "RECEIVED");
  assert.equal(returnBulkStatusOf("SCANNED", "DAMAGED"), "DAMAGED");
});

test("danh sách trộn / trạng thái đã xong việc / tab Chờ nhận hoàn: không có ô tích", () => {
  assert.equal(returnBulkStatusOf("SCANNED", ""), null);
  for (const done of ["RECEIVED_INTACT", "CLAIM_SETTLED", "WRITTEN_OFF", "AWAITING", "NONE"]) {
    assert.equal(returnBulkStatusOf("SCANNED", done), null);
  }
  assert.equal(returnBulkStatusOf("AWAITING", ""), null);
  // Trạng thái chi tiết sót lại từ tab kia không được mở ô tích ở tab Chờ nhận hoàn.
  assert.equal(returnBulkStatusOf("AWAITING", "RECEIVED"), null);
});

// ───────── việc của từng danh sách ─────────

test("Đã nhận · chờ nhập kho: chính = Nhập kho, phụ = Báo hỏng / mất (có hỏi lý do)", () => {
  const [main, side] = RETURN_BULK_ACTIONS.RECEIVED;
  assert.equal(main.key, "inbound");
  assert.equal(main.label, "Nhập kho");
  assert.equal(main.tone, "primary");
  assert.equal(main.askReason, false);
  assert.equal(side.key, "damaged");
  assert.equal(side.tone, "danger");
  assert.equal(side.askReason, true);
});

test("Hàng hỏng · chờ khiếu nại: chính = Nhập kho lại, phụ = Chốt hỏng / mất; hai việc khác hẳn việc của danh sách kia", () => {
  const [main, side] = RETURN_BULK_ACTIONS.DAMAGED;
  assert.equal(main.key, "reinbound");
  assert.equal(main.label, "Nhập kho");
  assert.equal(side.key, "writeOff");
  assert.equal(side.tone, "danger");
  // Đơn đã báo hỏng rồi — không hỏi lại lý do.
  assert.equal(side.askReason, false);
  const keys = new Set([...RETURN_BULK_ACTIONS.RECEIVED, ...RETURN_BULK_ACTIONS.DAMAGED].map((a) => a.key));
  assert.equal(keys.size, 4);
});

test("hộp xác nhận nói rõ hệ quả: nhập kho lại rút khỏi Thất thu, báo hỏng tính vào Thất thu, không dùng chữ Hao hụt", () => {
  const all = [...RETURN_BULK_ACTIONS.RECEIVED, ...RETURN_BULK_ACTIONS.DAMAGED];
  for (const a of all) {
    assert.ok(a.effect.length > 0);
    assert.doesNotMatch(a.effect + a.label + a.title(1), /hao hụt/i);
  }
  assert.match(RETURN_BULK_ACTIONS.RECEIVED[1].effect, /Thất thu hàng mất\/hỏng/);
  assert.match(RETURN_BULK_ACTIONS.DAMAGED[0].effect, /rút khỏi Thất thu hàng mất\/hỏng/);
  assert.match(RETURN_BULK_ACTIONS.DAMAGED[1].effect, /không cộng tồn kho/);
});

test("tiêu đề hộp xác nhận mang số đơn, có chấm nghìn", () => {
  assert.equal(RETURN_BULK_ACTIONS.RECEIVED[0].title(3), "Nhập kho 3 đơn");
  assert.equal(RETURN_BULK_ACTIONS.RECEIVED[1].title(1), "Báo hỏng / mất 1 đơn");
  assert.equal(RETURN_BULK_ACTIONS.DAMAGED[1].title(1200), "Chốt hỏng / mất 1.200 đơn");
});

test("lý do báo hỏng: bốn lựa chọn như web", () => {
  assert.deepEqual([...DAMAGE_REASONS], ["Hỏng / vỡ", "Thiếu hàng", "Bị tráo hàng", "Mất, kiện không về"]);
});

// ───────── chọn đơn ─────────

test("chỉ đơn đúng trạng thái của danh sách mới tích được (dòng cũ chưa tải lại bị loại)", () => {
  const rows = [row("a"), row("b", "RECEIVED_INTACT"), row("c"), row("d", "DAMAGED")];
  assert.deepEqual(selectableIds(rows, "RECEIVED"), ["a", "c"]);
  assert.deepEqual(selectableIds(rows, "DAMAGED"), ["d"]);
  assert.deepEqual(selectableIds([], "RECEIVED"), []);
});

test("tích / bỏ tích một đơn không sửa tập cũ", () => {
  const start = new Set(["a"]);
  const added = toggleSelected(start, "b");
  assert.deepEqual([...added].sort(), ["a", "b"]);
  const removed = toggleSelected(added, "a");
  assert.deepEqual([...removed], ["b"]);
  assert.deepEqual([...start], ["a"]);
});

test("ô Chọn tất cả: trống → gạch ngang → tích đủ; danh sách rỗng là trống", () => {
  const rows = [row("a"), row("b"), row("c", "RECEIVED_INTACT")];
  assert.equal(selectAllState(rows, "RECEIVED", new Set()), "none");
  assert.equal(selectAllState(rows, "RECEIVED", new Set(["a"])), "some");
  assert.equal(selectAllState(rows, "RECEIVED", new Set(["a", "b"])), "all");
  // id lạ (đơn đã rời màn) không làm ô thành "tích đủ".
  assert.equal(selectAllState(rows, "RECEIVED", new Set(["x", "y"])), "none");
  assert.equal(selectAllState([], "RECEIVED", new Set(["a"])), "none");
});

test("Chọn tất cả lấy mọi đơn tích được đang hiện, cắt ở trần 100 đơn một lượt", () => {
  const few = [row("a"), row("b", "DAMAGED"), row("c")];
  assert.deepEqual([...selectAllIds(few, "RECEIVED")], ["a", "c"]);
  const many = Array.from({ length: RETURN_BULK_MAX + 20 }, (_, i) => row(`id-${i}`));
  const picked = selectAllIds(many, "RECEIVED");
  assert.equal(picked.size, RETURN_BULK_MAX);
  assert.ok(picked.has("id-0"));
  assert.ok(picked.has(`id-${RETURN_BULK_MAX - 1}`));
  assert.ok(!picked.has(`id-${RETURN_BULK_MAX}`));
});

test("danh sách đổi: bỏ khỏi lựa chọn mọi đơn không còn trên màn hoặc đã đổi trạng thái", () => {
  const selected = new Set(["a", "b", "c"]);
  const rows = [row("a"), row("b", "RECEIVED_INTACT"), row("d")];
  assert.deepEqual([...pruneSelection(selected, rows, "RECEIVED")], ["a"]);
  // Rời danh sách có ô tích → không giữ lựa chọn nào.
  assert.deepEqual([...pruneSelection(selected, rows, null)], []);
  assert.deepEqual([...pruneSelection(new Set(), rows, "RECEIVED")], []);
});

test("tổng của các đơn đang tích: số đơn + số sản phẩm; số lượng lạ (âm, rỗng, chuỗi) không làm hỏng tổng", () => {
  const rows = [
    row("a", "RECEIVED", [2, 3]),
    row("b", "RECEIVED", [1]),
    row("c", "RECEIVED", [10]),
    { id: "d", returnStatus: "RECEIVED", items: [{ quantity: -4 }, { quantity: Number.NaN }, { quantity: "2" as unknown as number }] },
    { id: "e", returnStatus: "RECEIVED", items: [] },
  ];
  assert.deepEqual(selectionTotals(rows, new Set(["a", "b"])), { orders: 2, units: 6 });
  assert.deepEqual(selectionTotals(rows, new Set(["d", "e"])), { orders: 2, units: 2 });
  assert.deepEqual(selectionTotals(rows, new Set()), { orders: 0, units: 0 });
  // id không còn trên màn không được đếm.
  assert.deepEqual(selectionTotals(rows, new Set(["zzz"])), { orders: 0, units: 0 });
});

// ───────── câu báo kết quả ─────────

test("nhập kho xong: số đơn + số sản phẩm THỰC cộng", () => {
  const r = returnBulkReport("inbound", { processed: 3, skipped: 0, restockedUnits: 1250, failed: [] });
  assert.equal(r.tone, "ok");
  assert.equal(r.headline, "Đã nhập kho 3 đơn · cộng 1.250 sản phẩm vào tồn kho");
  assert.deepEqual(r.details, []);
});

test("nhập kho mà tồn không đổi (đơn đã cộng từ lúc hủy): nói rõ, không ghi 'cộng 0 sản phẩm'", () => {
  const r = returnBulkReport("reinbound", { processed: 2, skipped: 0, restockedUnits: 0 });
  assert.equal(r.tone, "ok");
  assert.match(r.headline, /^Đã nhập kho 2 đơn · tồn kho không đổi/);
  assert.doesNotMatch(r.headline, /cộng 0/);
});

test("cộng ít hơn số sản phẩm đã xác nhận (đơn đã cộng lúc hủy / chưa nối kho): có dòng giải thích", () => {
  const r = returnBulkReport("inbound", { processed: 3, skipped: 0, restockedUnits: 3, failed: [] }, 5);
  assert.equal(r.tone, "ok");
  assert.equal(r.headline, "Đã nhập kho 3 đơn · cộng 3 sản phẩm vào tồn kho");
  assert.equal(r.details.length, 1);
  assert.match(r.details[0], /^Các đơn đã chọn có 5 sản phẩm; phần không cộng là/);
  // Cộng đủ / cộng nhiều hơn ước tính / không biết số ước tính / có đơn bỏ qua: không thêm dòng này.
  assert.deepEqual(returnBulkReport("inbound", { processed: 3, skipped: 0, restockedUnits: 5 }, 5).details, []);
  assert.deepEqual(returnBulkReport("inbound", { processed: 3, skipped: 0, restockedUnits: 7 }, 5).details, []);
  assert.deepEqual(returnBulkReport("inbound", { processed: 3, skipped: 0, restockedUnits: 3 }).details, []);
  assert.deepEqual(returnBulkReport("inbound", { processed: 3, skipped: 0, restockedUnits: 3 }, Number.NaN).details, []);
  assert.equal(returnBulkReport("inbound", { processed: 2, skipped: 1, restockedUnits: 3 }, 5).details.length, 1);
  // Việc không cộng tồn thì không bao giờ có dòng này.
  assert.deepEqual(returnBulkReport("damaged", { processed: 3, skipped: 0 }, 5).details, []);
});

test("có đơn bị bỏ qua: báo số bỏ qua ở dòng phụ", () => {
  const r = returnBulkReport("damaged", { processed: 4, skipped: 2 });
  assert.equal(r.headline, "Đã báo hỏng / mất 4 đơn");
  assert.deepEqual(r.details, ["Bỏ qua 2 đơn đã được xử lý trước đó."]);
  assert.equal(returnBulkReport("writeOff", { processed: 1, skipped: 0 }).headline, "Đã chốt hỏng / mất 1 đơn");
});

test("không đơn nào còn xử lý được (người khác vừa làm xong): báo trung tính, không báo thành công", () => {
  const r = returnBulkReport("inbound", { processed: 0, skipped: 3, restockedUnits: 0, failed: [] });
  assert.equal(r.tone, "info");
  assert.equal(r.headline, "Không đơn nào còn ở trạng thái xử lý được");
  assert.deepEqual(r.details, ["Bỏ qua 3 đơn đã được xử lý trước đó."]);
});

test("có đơn lỗi: cảnh báo kèm mã đơn; quá 5 mã thì gom phần còn lại", () => {
  const some = returnBulkReport("inbound", {
    processed: 2,
    skipped: 0,
    restockedUnits: 4,
    failed: [{ orderCode: "A1", error: "x" }],
  });
  assert.equal(some.tone, "warn");
  assert.equal(some.headline, "Đã nhập kho 2 đơn · cộng 4 sản phẩm vào tồn kho");
  assert.match(some.details[0], /^1 đơn lỗi, chưa xử lý được: A1\./);

  const failed = Array.from({ length: 8 }, (_, i) => ({ orderCode: `M${i}`, error: "x" }));
  const many = returnBulkReport("inbound", { processed: 0, skipped: 0, restockedUnits: 0, failed });
  assert.equal(many.tone, "warn");
  assert.equal(many.headline, "Chưa đơn nào xử lý được");
  assert.match(many.details[0], /M0, M1, M2, M3, M4 và 3 đơn khác/);
});

test("số âm / thiếu trường từ máy chủ không in ra số âm", () => {
  const r = returnBulkReport("inbound", { processed: -1, skipped: -2 });
  assert.equal(r.tone, "info");
  assert.deepEqual(r.details, []);
});
