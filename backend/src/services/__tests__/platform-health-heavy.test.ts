import { describe, expect, it } from "vitest";
import { heavyGrowthFromSnapshots } from "../platform-health";
import { isSnapshotDue } from "../../workers/health-watch";

const at = (iso: string) => new Date(iso);
const full = { ownersActive30d: 120, ordersPerDay7d: 5000, ordersPeakDay30d: 9000, webhooksPerDay7d: 40000 };

describe("heavyGrowthFromSnapshots", () => {
  it("lấy bản chụp mới nhất và nói rõ lúc chụp", () => {
    const r = heavyGrowthFromSnapshots([
      { takenAt: at("2026-12-15T07:04:00Z"), growth: full },
      { takenAt: at("2026-12-14T15:44:00Z"), growth: { ...full, ordersPerDay7d: 1 } },
    ]);
    expect(r).toEqual({ ...full, heavyTakenAt: "2026-12-15T07:04:00.000Z" });
  });

  it("câu bị cắt giờ ghi 0 trong bản mới nhất → lùi về bản trước, các số khác giữ bản mới", () => {
    const r = heavyGrowthFromSnapshots([
      { takenAt: at("2026-12-15T07:04:00Z"), growth: { ...full, webhooksPerDay7d: 0 } },
      { takenAt: at("2026-12-14T15:44:00Z"), growth: { ...full, ordersPerDay7d: 1, webhooksPerDay7d: 39000 } },
    ]);
    expect(r?.webhooksPerDay7d).toBe(39000);
    expect(r?.ordersPerDay7d).toBe(5000);
  });

  it("mọi bản đều 0 hoặc thiếu trường → 0, không NaN", () => {
    const r = heavyGrowthFromSnapshots([{ takenAt: at("2026-12-15T07:04:00Z"), growth: { ordersPerDay7d: 0 } }]);
    expect(r).toMatchObject({ ownersActive30d: 0, ordersPerDay7d: 0, ordersPeakDay30d: 0, webhooksPerDay7d: 0 });
  });

  it("không có bản chụp dùng được → null để người gọi tự tính", () => {
    expect(heavyGrowthFromSnapshots([])).toBeNull();
    expect(heavyGrowthFromSnapshots([{ takenAt: at("2026-12-15T07:04:00Z"), growth: undefined }])).toBeNull();
  });
});

describe("isSnapshotDue", () => {
  const now = at("2026-12-15T07:00:00Z");
  it("khởi động lại khi bản chụp còn mới → không chụp", () => {
    expect(isSnapshotDue(at("2026-12-15T06:40:00Z"), null, now)).toBe(false);
    expect(isSnapshotDue(at("2026-12-14T19:00:01Z"), null, now)).toBe(false);
  });
  it("đủ 12 giờ hoặc chưa có bản nào → chụp", () => {
    expect(isSnapshotDue(at("2026-12-14T19:00:00Z"), null, now)).toBe(true);
    expect(isSnapshotDue(null, null, now)).toBe(true);
  });
  it("lượt vừa thử bị lỗi (không có bản mới) → chờ đủ nhịp, không chụp lại mỗi 30 phút", () => {
    expect(isSnapshotDue(at("2026-12-14T10:00:00Z"), at("2026-12-15T06:30:00Z"), now)).toBe(false);
  });
});
