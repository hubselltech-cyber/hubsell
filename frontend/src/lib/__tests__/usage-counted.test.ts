// Dòng "Số đơn cập nhật lúc …" của trang Gói dịch vụ — hàm thuần.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { usageCountedNote } from "../usage-counted";

const now = new Date("2026-12-30T07:30:00Z"); // 14:30 ngày 30/12 giờ Việt Nam

describe("usageCountedNote", () => {
  it("máy chủ vừa đếm ngay (không có giờ đếm) hoặc bản cũ: không ghi gì", () => {
    assert.equal(usageCountedNote({}, now), null);
    assert.equal(usageCountedNote({ countedAt: null, pending: false }, now), null);
    assert.equal(usageCountedNote({ countedAt: "không phải ngày" }, now), null);
  });

  it("cùng ngày: chỉ ghi giờ, theo giờ Việt Nam", () => {
    assert.equal(usageCountedNote({ countedAt: "2026-12-30T07:05:00Z" }, now), "Số đơn cập nhật lúc 14:05.");
    // 17:10 UTC ngày 29/12 = 00:10 ngày 30/12 giờ Việt Nam → vẫn là "cùng ngày".
    assert.equal(usageCountedNote({ countedAt: "2026-12-29T17:10:00Z" }, now), "Số đơn cập nhật lúc 00:10.");
  });

  it("khác ngày: kèm ngày/tháng", () => {
    assert.equal(usageCountedNote({ countedAt: "2026-12-29T09:45:00Z" }, now), "Số đơn cập nhật lúc 16:45 ngày 29/12.");
  });

  it("kỳ mới chưa đếm xong: nói rõ đang cập nhật, không in giờ cũ", () => {
    assert.equal(usageCountedNote({ pending: true, countedAt: null }, now), "Kỳ mới vừa bắt đầu, số đơn đang được cập nhật.");
  });
});
