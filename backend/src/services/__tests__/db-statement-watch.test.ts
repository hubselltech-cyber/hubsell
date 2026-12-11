// Thước đo câu lệnh (services/db-statement-watch.ts, lát 4.0 — 11/12/2026): phần quyết định, không cần database.
import { describe, expect, it } from "vitest";
import { hourStart, MAX_WINDOW_SEC, MIN_WINDOW_SEC, planStatementWatch } from "../db-statement-watch";

const at = (iso: string) => new Date(iso);

describe("planStatementWatch — mỗi giờ đúng một mẫu, mốc nằm ở database", () => {
  it("chưa có mốc → chỉ đặt mốc, không ghi mẫu (số cộng dồn từ 12/10 không phải 'một giờ')", () => {
    expect(planStatementWatch(null, at("2026-12-11T15:02:00Z"))).toEqual({ kind: "baseline", reason: "first" });
  });

  it("cùng giờ với mốc → bỏ qua, kể cả khi worker khởi động lại nhiều lần", () => {
    const base = at("2026-12-11T15:02:00Z");
    for (const now of ["2026-12-11T15:02:01Z", "2026-12-11T15:30:00Z", "2026-12-11T15:59:59Z"]) {
      expect(planStatementWatch(base, at(now))).toEqual({ kind: "skip" });
    }
  });

  it("sang giờ kế → mẫu mang nhãn GIỜ CHỨA MỐC TRƯỚC, kèm độ dài thật", () => {
    const plan = planStatementWatch(at("2026-12-11T13:02:00Z"), at("2026-12-11T14:01:00Z"));
    expect(plan).toEqual({ kind: "sample", bucketStart: at("2026-12-11T13:00:00Z"), windowSec: 59 * 60 });
  });

  it("khoảng đo ngắn hơn 30 phút (mốc đặt cuối giờ) → đặt lại mốc, không ghi mẫu", () => {
    const plan = planStatementWatch(at("2026-12-11T13:50:00Z"), at("2026-12-11T14:02:00Z"));
    expect(plan).toEqual({ kind: "baseline", reason: "gap" });
  });

  it("worker nghỉ quá 90 phút → đặt lại mốc, không ghi một 'giờ' dài bất thường", () => {
    const plan = planStatementWatch(at("2026-12-11T10:03:00Z"), at("2026-12-11T13:01:00Z"));
    expect(plan).toEqual({ kind: "baseline", reason: "gap" });
  });

  it("đúng hai biên 30 và 90 phút vẫn ghi mẫu", () => {
    const base = at("2026-12-11T13:45:00Z");
    expect(planStatementWatch(base, new Date(base.getTime() + MIN_WINDOW_SEC * 1000)).kind).toBe("sample");
    expect(planStatementWatch(base, new Date(base.getTime() + MAX_WINDOW_SEC * 1000)).kind).toBe("sample");
    expect(planStatementWatch(base, new Date(base.getTime() + MAX_WINDOW_SEC * 1000 + 1000)).kind).toBe("baseline");
  });

  it("đồng hồ lùi (now trước mốc) → bỏ qua, không ghi mẫu âm", () => {
    expect(planStatementWatch(at("2026-12-11T15:02:00Z"), at("2026-12-11T14:58:00Z"))).toEqual({ kind: "skip" });
  });

  it("hourStart cắt về đầu giờ UTC", () => {
    expect(hourStart(at("2026-12-11T15:59:59.999Z"))).toEqual(at("2026-12-11T15:00:00Z"));
  });
});
