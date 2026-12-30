// ============================================================
// SỐ ĐƠN CỦA KỲ LÀ KẾT QUẢ VIỆC NỀN (lát B3, services/plan-usage.ts) — phần THUẦN: nhịp đếm lại, công tắc, thước đo
// chạy bóng, tiền vượt tính bằng số nguyên, và hàng rào "câu của đường request không chạm bảng Order".
// ============================================================
import { describe, expect, it } from "vitest";

import { cycleWindowSql, overageAmount } from "../plan-overage";
import {
  USAGE_MAX_INTERVAL_MS,
  USAGE_MIN_INTERVAL_MS,
  USAGE_OVER_INTERVAL_MS,
  createShadowMeter,
  cycleUsageKey,
  monthUsagePeriod,
  nextCountDelayMs,
  planUsageMode,
  quotaLevelOf,
  storedUsageFor,
} from "../plan-usage";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const START = new Date("2026-12-01T00:00:00Z");
const END = new Date("2026-12-31T00:00:00Z");
const at = (days: number) => new Date(START.getTime() + days * DAY);

describe("planUsageMode", () => {
  it("trống / giá trị lạ = đường cũ; shadow và stored nhận cả chữ hoa, khoảng trắng", () => {
    expect(planUsageMode({})).toBe("live");
    expect(planUsageMode({ PLAN_USAGE_MODE: "" })).toBe("live");
    expect(planUsageMode({ PLAN_USAGE_MODE: "on" })).toBe("live");
    expect(planUsageMode({ PLAN_USAGE_MODE: " Shadow " })).toBe("shadow");
    expect(planUsageMode({ PLAN_USAGE_MODE: "STORED" })).toBe("stored");
  });
});

describe("nextCountDelayMs — bao lâu nữa đếm lại", () => {
  const base = { billable: false, periodStart: START, periodEnd: END };

  it("không có trần: mỗi ngày một lượt", () => {
    expect(nextCountDelayMs({ ...base, orders: 5_000, limit: null, now: at(10) })).toBe(USAGE_MAX_INTERVAL_MS);
    expect(nextCountDelayMs({ ...base, orders: 5_000, limit: 0, now: at(10) })).toBe(USAGE_MAX_INTERVAL_MS);
  });

  it("chưa có đơn nào: mỗi ngày một lượt", () => {
    expect(nextCountDelayMs({ ...base, orders: 0, limit: 1_000, now: at(10) })).toBe(USAGE_MAX_INTERVAL_MS);
  });

  it("còn xa mốc 80 %: thưa; sát mốc: dày tới mức tối thiểu", () => {
    // 10 ngày được 100 / 1.000 đơn (10 đơn / ngày). Tới mốc 800 còn 700 đơn = 70 ngày; nhân tốc độ ×10, lấy nửa → 3,5 ngày → kẹp 24 giờ.
    expect(nextCountDelayMs({ ...base, orders: 100, limit: 1_000, now: at(10) })).toBe(USAGE_MAX_INTERVAL_MS);
    // 10 ngày được 700 / 1.000 (70 đơn / ngày). Còn 100 đơn = 1,43 ngày; ×10, nửa → 0,0714 ngày ≈ 103 phút.
    const mid = nextCountDelayMs({ ...base, orders: 700, limit: 1_000, now: at(10) });
    expect(Math.round(mid / MIN)).toBe(103);
    // Còn 1 đơn tới mốc: tối thiểu.
    expect(nextCountDelayMs({ ...base, orders: 799, limit: 1_000, now: at(10) })).toBe(USAGE_MIN_INTERVAL_MS);
  });

  it("mốc kế sau 80 % là 100 %, sau 100 % (gói khóa mềm) là 120 %, qua 120 % thì hết mốc", () => {
    const d = (orders: number) => nextCountDelayMs({ ...base, orders, limit: 1_000, now: at(20) });
    // 20 ngày được 900 đơn (45 đơn / ngày); tới 1.000 còn 100 → 2,22 ngày /10 /2 = 160 phút.
    expect(Math.round(d(900) / MIN)).toBe(160);
    // 1.100 đơn (55 / ngày); tới 1.200 còn 100 → 1,82 ngày /20 = 131 phút.
    expect(Math.round(d(1_100) / MIN)).toBe(131);
    expect(d(1_200)).toBe(USAGE_MAX_INTERVAL_MS);
    expect(d(5_000)).toBe(USAGE_MAX_INTERVAL_MS);
  });

  it("gói tính tiền phần vượt đã vượt trần: mỗi giờ một lượt (số tạm tính cần mới)", () => {
    expect(nextCountDelayMs({ ...base, billable: true, orders: 1_000, limit: 1_000, now: at(20) })).toBe(USAGE_OVER_INTERVAL_MS);
    expect(nextCountDelayMs({ ...base, billable: true, orders: 9_999, limit: 1_000, now: at(20) })).toBe(USAGE_OVER_INTERVAL_MS);
  });

  it("tốc độ gần đây cao hơn trung bình cả kỳ thì dùng tốc độ gần đây (ngày sale)", () => {
    const calm = nextCountDelayMs({ ...base, orders: 500, limit: 1_000, now: at(20) });
    // Cùng 500 đơn, nhưng 2 giờ trước mới 300: 100 đơn / giờ. Tới 800 còn 300 → 3 giờ /10 /2 = 9 phút → kẹp 15 phút.
    const burst = nextCountDelayMs({
      ...base,
      orders: 500,
      limit: 1_000,
      now: at(20),
      previous: { orders: 300, countedAt: new Date(at(20).getTime() - 2 * HOUR) },
    });
    // Bình thường: 25 đơn / ngày, tới 800 còn 300 đơn = 12 ngày; ×10, lấy nửa → 0,6 ngày = 864 phút.
    expect(Math.round(calm / MIN)).toBe(864);
    expect(burst).toBe(USAGE_MIN_INTERVAL_MS);
  });

  it("không bao giờ hẹn quá cuối kỳ; kỳ đã hết thì đếm lại sớm nhất", () => {
    const nearEnd = new Date(END.getTime() - 40 * MIN);
    expect(nextCountDelayMs({ ...base, orders: 10, limit: 1_000, now: nearEnd })).toBe(40 * MIN);
    // Sát cuối kỳ hơn cả mức tối thiểu: vẫn hẹn đúng cuối kỳ (sang kỳ mới là số cũ hết giá trị).
    const veryNear = new Date(END.getTime() - 3 * MIN);
    expect(nextCountDelayMs({ ...base, orders: 10, limit: 1_000, now: veryNear })).toBe(3 * MIN);
    const after = new Date(END.getTime() + HOUR);
    expect(nextCountDelayMs({ ...base, orders: 10, limit: 1_000, now: after })).toBe(USAGE_MIN_INTERVAL_MS);
  });
});

describe("storedUsageFor / khóa kỳ", () => {
  const countedAt = new Date("2026-12-10T03:00:00Z");

  it("chỉ nhận số của ĐÚNG kỳ; kỳ khác hoặc thiếu cột thì coi như chưa có", () => {
    const row = { usageOrders: 42, usageKey: "2026-12", usageCountedAt: countedAt };
    expect(storedUsageFor(row, "2026-12")).toEqual({ orders: 42, countedAt });
    expect(storedUsageFor(row, "2027-01")).toBeNull();
    expect(storedUsageFor({ ...row, usageOrders: null }, "2026-12")).toBeNull();
    expect(storedUsageFor({ ...row, usageCountedAt: null }, "2026-12")).toBeNull();
    expect(storedUsageFor({ usageOrders: 0, usageKey: "2026-12", usageCountedAt: countedAt }, "2026-12")).toEqual({ orders: 0, countedAt });
  });

  it("khóa chu kỳ trùng dạng cột quotaMonth đang dùng; kỳ tháng theo giờ Việt Nam", () => {
    expect(cycleUsageKey(new Date("2026-11-20T03:04:05.678Z"))).toBe("c:2026-11-20T03:04");
    // 17:30 UTC ngày 31/12 = 00:30 ngày 01/01 giờ Việt Nam → đã sang kỳ tháng 01/2027.
    const p = monthUsagePeriod(new Date("2026-12-31T17:30:00Z"));
    expect(p.key).toBe("2027-01");
    expect(p.start.toISOString()).toBe("2026-12-31T17:00:00.000Z");
    expect(p.end.toISOString()).toBe("2027-01-31T17:00:00.000Z");
    expect(p.cycle).toBeNull();
  });
});

describe("overageAmount — tiền vượt làm tròn tới đồng như ROUND kiểu numeric của câu SQL", () => {
  it("các ca nửa đồng và sai số dấu phẩy động", () => {
    expect(overageAmount(0, 70)).toBe(0);
    expect(overageAmount(-5, 70)).toBe(0);
    expect(overageAmount(3, 0)).toBe(0);
    expect(overageAmount(20, 65)).toBe(1_300);
    expect(overageAmount(6, 14_142.86)).toBe(84_857); // 84.857,16
    expect(overageAmount(1, 0.5)).toBe(1); // nửa đồng làm tròn lên như numeric
    expect(overageAmount(3, 0.5)).toBe(2); // 1,5 → 2
    expect(overageAmount(1, 1.005)).toBe(1); // đơn giá chỉ tới 2 chữ số: 1,005 đọc là 1,01 → 1 (dấu phẩy động thô sẽ lệch)
    expect(overageAmount(7, 59.95)).toBe(420); // 419,65
    expect(overageAmount(1_000_000, 69.9)).toBe(69_900_000);
  });
});

describe("quotaLevelOf", () => {
  it("0 / 80 / 100 / 120 theo tỷ lệ; không trần thì 0", () => {
    expect(quotaLevelOf(79, 100)).toBe(0);
    expect(quotaLevelOf(80, 100)).toBe(80);
    expect(quotaLevelOf(100, 100)).toBe(100);
    expect(quotaLevelOf(119, 100)).toBe(100);
    expect(quotaLevelOf(120, 100)).toBe(120);
    expect(quotaLevelOf(999, null)).toBe(0);
    expect(quotaLevelOf(999, 0)).toBe(0);
  });
});

describe("thước đo chạy bóng", () => {
  it("không có lượt nào thì không in; có thì in đủ số và mở cửa sổ mới", () => {
    let announced = 0;
    const m = createShadowMeter(() => announced++);
    expect(m.drain()).toBeNull();
    const now = new Date("2026-12-10T04:00:00Z");
    const stored = (orders: number, minutesAgo: number) => ({ orders, countedAt: new Date(now.getTime() - minutesAgo * MIN) });
    m.note({ live: 50, stored: null, limit: 100, now }); // chưa có số lưu
    m.note({ live: 50, stored: stored(50, 10), limit: 100, now }); // khớp
    m.note({ live: 82, stored: stored(78, 30), limit: 100, now }); // lệch 4, KHÁC MỐC (80 so với 0)
    m.note({ live: 60, stored: stored(58, 20), limit: null, now }); // lệch 2, không trần nên không khác mốc
    expect(announced).toBe(1);
    expect(m.drain()).toBe(
      "[Gói bóng] 10 phút: 4 lượt tính · chưa có số lưu 1 · so được 3 · khớp tuyệt đối 1 · lệch trung bình 2.0 đơn (lớn nhất 4)" +
        " · tuổi số lưu trung bình 20 phút (lớn nhất 30) · KHÁC MỐC 1"
    );
    expect(m.drain()).toBeNull();
  });
});

describe("HÀNG RÀO: câu chu kỳ của đường request không chạm bảng Order", () => {
  it("cycleWindowSql chỉ đọc chứng từ + gói; không có \"Order\" trong câu", () => {
    const sql = cycleWindowSql("owner_x", new Date("2026-12-10T00:00:00Z"), 70);
    const text = sql.strings.join("?");
    expect(text).toContain('"package_payments"');
    expect(text).not.toContain('"Order"');
    expect(text).toContain("0::int AS orders_counted");
  });
});
