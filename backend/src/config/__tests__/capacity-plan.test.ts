// Hàm thuần của kế hoạch sức chứa (mục Sức khỏe HQ, docs/HQ-SUC-KHOE.md).
import { describe, expect, it } from "vitest";
import {
  ADS_QUOTA_MILESTONES,
  ALL_MILESTONES,
  CAPACITY_MILESTONES,
  CURRENT_INFRA,
  daysToReach,
  dbDiskPct,
  isMilestoneReached,
  levelFor,
  locateOnTimeline,
  milestoneEta,
  nextAdsQuotaMilestone,
  ramLevel,
  slopePerDay,
  type GrowthMetrics,
} from "../capacity-plan";

const base: GrowthMetrics = { channels: 3, owners: 5, ordersPerDay: 40, dbPct: 10, ramPct: 30, connPct: 10, shopeeAdsShops: 14 };

describe("timeline mốc", () => {
  it("M0 luôn chạm; 3 gian đang ở M0, kế tiếp M1", () => {
    const { current, next } = locateOnTimeline(base);
    expect(current.key).toBe("M0");
    expect(next?.key).toBe("M1");
  });
  it("chạm mốc khi BẤT KỲ điều kiện đúng — 25 gian đủ M1 dù chủ shop ít; 600 đơn/ngày với 3 gian cũng đủ M1", () => {
    const m1 = CAPACITY_MILESTONES.find((m) => m.key === "M1")!;
    expect(isMilestoneReached(m1, { ...base, channels: 25 })).toBe(true);
    expect(isMilestoneReached(m1, { ...base, ordersPerDay: 600 })).toBe(true);
    expect(isMilestoneReached(m1, { ...base, dbPct: 65 })).toBe(true);
    expect(isMilestoneReached(m1, base)).toBe(false);
  });
  it("mọi mốc ≥M1 đều có điều kiện đơn/ngày (một khách vài nghìn đơn không bị bỏ sót)", () => {
    for (const m of CAPACITY_MILESTONES.slice(1)) {
      expect(m.conditions.some((c) => c.metric === "ordersPerDay")).toBe(true);
      expect(m.conditions.some((c) => c.metric === "channels")).toBe(true);
    }
  });
  it("một khách 3.000 đơn/ngày với 5 gian → đứng ở M2 (mốc cao kéo mốc thấp), kế tiếp M3", () => {
    const { current, next } = locateOnTimeline({ ...base, channels: 5, ordersPerDay: 3000 });
    expect(current.key).toBe("M2");
    expect(next?.key).toBe("M3");
  });
  it("mốc đang ở = mốc cao nhất đã chạm theo thứ tự; 120 gian → M2, kế M3", () => {
    const { current, next } = locateOnTimeline({ ...base, channels: 120, owners: 200 });
    expect(current.key).toBe("M2");
    expect(next?.key).toBe("M3");
  });
  it("vượt mọi mốc → next = null", () => {
    expect(locateOnTimeline({ ...base, channels: 20000 }).next).toBeNull();
  });
  it("mốc nào cũng có checklist, mốc ≥M1 có điều kiện + nâng gói", () => {
    for (const m of CAPACITY_MILESTONES) {
      expect(m.checklist.length).toBeGreaterThan(0);
      if (m.key !== "M0") {
        expect(m.conditions.length).toBeGreaterThan(0);
        expect(m.upgrades.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("mốc quota Ads Shopee Đ2/Đ3/Đ4 (docs/ADS-NHIP-CANH-BAO.md 13.5, 19/10/2026)", () => {
  it("chuỗi riêng, chỉ đếm gian Shopee nối Hubsell Ads, thứ tự 200 → 500 → 800", () => {
    expect(ADS_QUOTA_MILESTONES.map((m) => m.key)).toEqual(["D2", "D3", "D4"]);
    for (const m of ADS_QUOTA_MILESTONES) {
      expect(m.conditions).toEqual([{ metric: "shopeeAdsShops", gte: expect.any(Number) }]);
      expect(m.checklist.length).toBeGreaterThan(0);
    }
    expect(ADS_QUOTA_MILESTONES.map((m) => m.conditions[0].gte)).toEqual([200, 500, 800]);
  });
  it("14 gian → kế tiếp Đ2; 250 → Đ3; 900 → không còn mốc", () => {
    expect(nextAdsQuotaMilestone(base)?.key).toBe("D2");
    expect(nextAdsQuotaMilestone({ ...base, shopeeAdsShops: 250 })?.key).toBe("D3");
    expect(nextAdsQuotaMilestone({ ...base, shopeeAdsShops: 900 })).toBeNull();
  });
  it("gian tổng (M) không kéo mốc Ads: 600 gian tổng nhưng 14 gian Ads → vẫn chưa chạm Đ2", () => {
    const g = { ...base, channels: 600 };
    expect(isMilestoneReached(ADS_QUOTA_MILESTONES[0], g)).toBe(false);
    expect(locateOnTimeline(g).current.key).toBe("M3");
  });
  it("Đ3 là mốc mở ticket; ALL_MILESTONES gộp cả hai chuỗi, khóa không trùng", () => {
    expect(ADS_QUOTA_MILESTONES[1].title).toMatch(/TICKET/);
    const keys = ALL_MILESTONES.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining(["M0", "D2", "D3", "D4"]));
  });
  it("ETA Đ2 theo xu hướng gian Ads: 14 gian, +2/ngày → 93 ngày", () => {
    const eta = milestoneEta(ADS_QUOTA_MILESTONES[0], base, { shopeeAdsShops: 2 });
    expect(eta.days).toBe(93);
    expect(eta.by?.metric).toBe("shopeeAdsShops");
  });
});

describe("dự báo ETA", () => {
  const day = 24 * 3600 * 1000;
  const series = (start: number, perDay: number, n = 10) =>
    Array.from({ length: n }, (_, i) => ({ t: i * day, v: start + perDay * i }));

  it("slope theo ngày từ chuỗi tăng đều; thiếu điểm hoặc không tăng → null", () => {
    expect(slopePerDay(series(3, 2))).toBeCloseTo(2, 5);
    expect(slopePerDay(series(3, 2, 5))).toBeNull();
    expect(slopePerDay(series(10, 0))).toBeNull();
    expect(slopePerDay(series(10, -1))).toBeNull();
  });
  it("daysToReach: đã vượt = 0; không tăng = null; tăng 2/ngày từ 3 tới 20 = 9 ngày", () => {
    expect(daysToReach(25, 20, 2)).toBe(0);
    expect(daysToReach(3, 20, null)).toBeNull();
    expect(daysToReach(3, 20, 2)).toBe(9);
  });
  it("milestoneEta lấy điều kiện chạm SỚM NHẤT", () => {
    const m1 = CAPACITY_MILESTONES.find((m) => m.key === "M1")!;
    const eta = milestoneEta(m1, base, { channels: 1, owners: 10 }); // owners 5→50 = 5 ngày, channels 3→20 = 17
    expect(eta.days).toBe(5);
    expect(eta.by?.metric).toBe("owners");
    expect(milestoneEta(m1, base, {}).days).toBeNull();
  });
});

describe("levelFor", () => {
  it("vàng/đỏ theo ngưỡng", () => {
    expect(levelFor(10, 60, 80)).toBe("ok");
    expect(levelFor(65, 60, 80)).toBe("warn");
    expect(levelFor(80, 60, 80)).toBe("crit");
  });
});

describe("ramLevel", () => {
  it("RSS cao nhưng heap thấp → ổn (số prod 29/09: heap 64/368, RSS 375/512)", () => {
    expect(ramLevel(17, 73)).toBe("ok");
  });
  it("vàng/đỏ theo heap", () => {
    expect(ramLevel(70, 50)).toBe("warn");
    expect(ramLevel(85, 50)).toBe("crit");
  });
  it("RSS sát trần gói → đỏ dù heap thấp", () => {
    expect(ramLevel(17, 85)).toBe("crit");
  });
  it("không đọc được trần heap → chỉ xét RSS", () => {
    expect(ramLevel(null, 73)).toBe("ok");
    expect(ramLevel(null, 90)).toBe("crit");
  });
});

describe("% ổ DB đã dùng (26/11/2026: mẫu số = ổ đã cấp, tử số = database + WAL)", () => {
  it("số prod 26/11: 7.412 MB + WAL 1.024 MB trên ổ 12.288 MB = 69 % (khớp biểu đồ Disk của Supabase), không còn 90 %", () => {
    expect(dbDiskPct(7412, 1024, 12288)).toBe(69);
  });
  it("số prod 11/12: ổ đã tự nở 18 GB → 9.603 MB + WAL 1.024 MB = 58 % (Supabase ghi 60 % vì có thêm System ~0,2 GB), không còn 86 %", () => {
    expect(CURRENT_INFRA.dbSizeMb).toBe(18432);
    expect(dbDiskPct(9603, 1024, 12288)).toBe(86);
    expect(dbDiskPct(9603, 1024, CURRENT_INFRA.dbSizeMb)).toBe(58);
  });
  it("không đọc được WAL → chỉ tính database", () => {
    expect(dbDiskPct(7412, null, 12288)).toBe(60);
  });
  it("không đọc được database hoặc ổ khai 0 → null (thẻ hiện 'không đọc được', không đỏ oan)", () => {
    expect(dbDiskPct(null, 1024, 12288)).toBeNull();
    expect(dbDiskPct(7412, 1024, 0)).toBeNull();
  });
  it("WAL âm (dữ liệu hỏng) không làm giảm số", () => {
    expect(dbDiskPct(6000, -500, 12000)).toBe(50);
  });
  it("vượt ổ khai (ổ đã nở mà chưa sửa CURRENT_INFRA) → trên 100, vẫn đỏ", () => {
    expect(dbDiskPct(12000, 1024, 12288)).toBe(106);
    expect(levelFor(dbDiskPct(12000, 1024, 12288)!, 60, 80)).toBe("crit");
  });
});
