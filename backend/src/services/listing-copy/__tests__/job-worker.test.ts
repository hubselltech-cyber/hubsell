// Luật gom trạng thái job / đợt từ trạng thái các gian đích (thuần). Phần worker chạm DB + sàn không test ở đây.
import { describe, expect, it } from "vitest";
import { linkableVariants, rollupStatus } from "../job-worker";

describe("linkableVariants", () => {
  it("chỉ ghi ngay phân loại có mã và mã không trùng trong bài; trống / trùng để lượt kéo danh mục đưa về", () => {
    const v = (sku: string) => ({ sku });
    expect(linkableVariants([v("A"), v("B")]).map((x) => x.sku)).toEqual(["A", "B"]);
    expect(linkableVariants([v(""), v("  "), v("A")]).map((x) => x.sku)).toEqual(["A"]);
    // Trùng mã (kể cả khác hoa thường / khoảng trắng) → bỏ cả nhóm, không để dòng sau đè dòng trước.
    expect(linkableVariants([v("JS051"), v("js051 "), v("X")]).map((x) => x.sku)).toEqual(["X"]);
    expect(linkableVariants([v(""), v("")])).toEqual([]);
  });
});

describe("rollupStatus", () => {
  it("còn gian đang xếp hàng / đang đăng → SUBMITTED, kể cả khi gian khác đã xong", () => {
    expect(rollupStatus(["LISTED", "QUEUED"])).toBe("SUBMITTED");
    expect(rollupStatus(["FAILED", "RUNNING", "PENDING"])).toBe("SUBMITTED");
  });
  it("chưa gian nào đăng → DRAFT; mọi gian lên hoặc chờ duyệt → DONE", () => {
    expect(rollupStatus(["PENDING", "PENDING"])).toBe("DRAFT");
    expect(rollupStatus([])).toBe("DRAFT");
    expect(rollupStatus(["LISTED", "PENDING_REVIEW"])).toBe("DONE");
  });
  it("không gian nào lên và không còn gian chờ → FAILED; còn lại → PARTIAL", () => {
    expect(rollupStatus(["FAILED", "FAILED"])).toBe("FAILED");
    expect(rollupStatus(["LISTED", "FAILED"])).toBe("PARTIAL");
    expect(rollupStatus(["LISTED", "PENDING"])).toBe("PARTIAL");
    expect(rollupStatus(["FAILED", "PENDING"])).toBe("PARTIAL");
  });
});
