// Dấu hiệu "Số đơn của gói (worker đếm)" trên HQ Sức khỏe (lát B3) — hàm thuần.
import { describe, expect, it } from "vitest";

import { planUsageSignal, type PlanUsageHealth } from "../platform-health";

const base: PlanUsageHealth = { mode: "stored", due: 0, neverCounted: 0, oldestOverdueMin: 0 };

describe("planUsageSignal", () => {
  it("không đọc được: vàng, chỉ tới migration", () => {
    const [value, level, hint] = planUsageSignal(null);
    expect(value).toBe("không đọc được");
    expect(level).toBe("warn");
    expect(hint).toContain("20261230150000_subscription_usage_snapshot");
  });

  it("đường cũ: xanh, nói rõ đang tắt", () => {
    const [value, level] = planUsageSignal({ ...base, mode: "live", due: 583, neverCounted: 583, oldestOverdueMin: 9_999 });
    expect(value).toContain("tắt");
    expect(level).toBe("ok");
  });

  it("đường mới, hàng vé chạy kịp: xanh", () => {
    const [value, level] = planUsageSignal({ ...base, due: 3, oldestOverdueMin: 2 });
    expect(value).toBe("đường mới · 3 thuê bao tới hạn · quá hạn lâu nhất 2'");
    expect(level).toBe("ok");
  });

  it("chạy bóng lúc mới bật: còn dòng chưa từng đếm, chưa quá ngưỡng thì vẫn xanh", () => {
    const [value, level] = planUsageSignal({ mode: "shadow", due: 400, neverCounted: 380, oldestOverdueMin: 20 });
    expect(value).toBe("chạy bóng · 400 thuê bao tới hạn · quá hạn lâu nhất 20' · 380 chưa từng đếm");
    expect(level).toBe("ok");
  });

  it("quá hạn 45 phút: vàng; 180 phút: đỏ, và nói rõ không sai số", () => {
    expect(planUsageSignal({ ...base, due: 50, oldestOverdueMin: 44 })[1]).toBe("ok");
    expect(planUsageSignal({ ...base, due: 50, oldestOverdueMin: 45 })[1]).toBe("warn");
    const [, level, hint] = planUsageSignal({ ...base, due: 500, oldestOverdueMin: 180 });
    expect(level).toBe("crit");
    expect(hint).toContain("không sai số");
  });
});
