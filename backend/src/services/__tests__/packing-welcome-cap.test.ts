// Trần thư chào Hubsell Packing mỗi ngày (lát S7, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) — không gửi thư thật.
import { describe, expect, it } from "vitest";

import { PACKING_WELCOME_MAILS_PER_DAY, takePackingWelcomeSlot } from "../customer-mails";

describe("trần thư chào Packing", () => {
  it("trong ngày: đủ trần thì thôi; sang ngày mới (giờ Việt Nam) đếm lại từ đầu", () => {
    // 10:00 ngày 05/01/2001 giờ Việt Nam
    const day1 = Date.UTC(2001, 0, 5, 3, 0, 0);
    expect(takePackingWelcomeSlot(day1, 2)).toBe(true);
    expect(takePackingWelcomeSlot(day1 + 1, 2)).toBe(true);
    expect(takePackingWelcomeSlot(day1 + 2, 2)).toBe(false);
    expect(takePackingWelcomeSlot(day1 + 3, 2)).toBe(false);
    // 23:59 cùng ngày giờ Việt Nam vẫn là ngày đó; 00:00 là ngày sau.
    const lastMinute = Date.UTC(2001, 0, 5, 16, 59, 0);
    expect(takePackingWelcomeSlot(lastMinute, 2)).toBe(false);
    expect(takePackingWelcomeSlot(lastMinute + 60_000, 2)).toBe(true);
  });

  it("trần mặc định là một số dương có nghĩa", () => {
    expect(PACKING_WELCOME_MAILS_PER_DAY).toBeGreaterThanOrEqual(20);
  });
});
