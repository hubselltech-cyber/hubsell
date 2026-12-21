// ============================================================
// Dấu hiệu "Nạp lịch sử gian mới" trên trang Sức khỏe (lát 3.10b, 21/12/2026).
// Ngưỡng đứng mốc 2 giờ: anh Trung chốt (config/capacity-plan.ts). Chạy bóng nên
// cả đứng mốc lẫn đơn lạ trên bản kê chỉ ở mức vàng.
// ============================================================
import { describe, expect, it } from "vitest";
import { historySignal, type HistoryHealth } from "../platform-health";

const base: HistoryHealth = {
  loading: 0,
  stuck: 0,
  stuckShop: null,
  longestHours: null,
  unknownChannels: 0,
  unknownOrders: 0,
  unknownWorstShop: null,
};

describe("historySignal", () => {
  it("không gian nào đang nạp, không đơn lạ → xanh", () => {
    const [value, level] = historySignal(base);
    expect(level).toBe("ok");
    expect(value).toBe("không gian nào đang nạp");
  });

  it("gian đang nạp bình thường → xanh, nêu gian nạp lâu nhất", () => {
    const [value, level] = historySignal({ ...base, loading: 3, longestHours: 0.4 });
    expect(level).toBe("ok");
    expect(value).toBe("3 gian đang nạp, lâu nhất 0.4 giờ");
  });

  it("có gian đứng mốc quá 2 giờ → vàng, nêu tên gian và cách soi nhật ký", () => {
    const [value, level, hint] = historySignal({
      ...base,
      loading: 2,
      longestHours: 5.2,
      stuck: 1,
      stuckShop: "SHOPEE · Gian A",
    });
    expect(level).toBe("warn");
    expect(value).toContain("1 gian đứng mốc quá 2 giờ (SHOPEE · Gian A)");
    expect(hint).toContain("[Nạp lịch sử]");
  });

  it("gian đã nạp xong mà bản kê còn nhắc đơn Hubsell không có → vàng, nêu số mã và gian nhiều nhất", () => {
    const [value, level, hint] = historySignal({
      ...base,
      unknownChannels: 2,
      unknownOrders: 58_557,
      unknownWorstShop: "TIKTOK · Gian B",
    });
    expect(level).toBe("warn");
    expect(value).toContain("2 gian có đơn trên bản kê mà Hubsell thiếu (58557 mã, nhiều nhất TIKTOK · Gian B)");
    expect(hint).toContain("Chạy bóng");
  });

  it("không đọc được (cột chưa có) → vàng, nhắc migration", () => {
    const [value, level, hint] = historySignal(null);
    expect(level).toBe("warn");
    expect(value).toBe("không đọc được");
    expect(hint).toContain("20261221230000");
  });
});
