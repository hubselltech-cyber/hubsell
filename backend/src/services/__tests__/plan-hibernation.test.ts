// Hàm thuần của ngủ đông gian hết gói (15/10/2026, services/plan-hibernation.ts):
// mốc ân hạn, dữ liệu đặt cờ / đánh thức, điều kiện lọc. Không chạm DB.
import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import {
  HIBERNATE_FAR_FUTURE,
  WAKE_CATCHUP_MAX_DAYS,
  awakeChannelsWhere,
  hibernateChannelData,
  hibernationCandidatesWhere,
  isHibernated,
  wakeChannelData,
} from "../plan-hibernation";
import {
  EXPIRED_GRACE_CHANGE_AT,
  EXPIRED_GRACE_DAYS,
  EXPIRED_GRACE_DAYS_LEGACY,
  expiredGraceDaysFor,
  expiredLockDeadline,
  pastExpiredGraceWhere,
} from "../plan-enforcement";
import { WATERMARK_FLOOR_DAYS, planOrderWindow } from "../order-watermark";

const DAY_MS = 86_400_000;
const now = new Date("2026-10-15T10:00:00.000Z");

// Khớp một kỳ hạn với điều kiện Prisma của pastExpiredGraceWhere — chạy lại đúng phép so
// sánh `lt` / `gte` trong JS để soi biên mà không cần DB.
function matchesPastGrace(periodEnd: Date, at: Date): boolean {
  const t = periodEnd.getTime();
  return pastExpiredGraceWhere(at).OR.some((c) => {
    const f = c.currentPeriodEnd as { lt: Date; gte?: Date };
    return t < f.lt.getTime() && (f.gte === undefined || t >= f.gte.getTime());
  });
}

describe("ân hạn hết gói — 2 ngày từ mốc hiệu lực, trước mốc còn 7 ngày (12/12/2026)", () => {
  it("hằng số: 2 ngày, mức cũ 7 ngày, mốc hiệu lực 00:00 01/01/2027 giờ Việt Nam", () => {
    expect(EXPIRED_GRACE_DAYS).toBe(2);
    expect(EXPIRED_GRACE_DAYS_LEGACY).toBe(7);
    expect(EXPIRED_GRACE_CHANGE_AT.toISOString()).toBe("2026-12-31T17:00:00.000Z");
  });

  it("expiredGraceDaysFor: kỳ kết thúc trước mốc → 7; đúng mốc và sau mốc → 2", () => {
    expect(expiredGraceDaysFor(new Date(EXPIRED_GRACE_CHANGE_AT.getTime() - 1))).toBe(7);
    expect(expiredGraceDaysFor(EXPIRED_GRACE_CHANGE_AT)).toBe(2);
    expect(expiredGraceDaysFor(new Date("2027-03-15T03:00:00.000Z"))).toBe(2);
    expect(expiredGraceDaysFor(now)).toBe(7); // 15/10/2026
  });

  it("expiredLockDeadline = kỳ hạn + số ngày ân hạn của chính kỳ đó", () => {
    const after = new Date("2027-02-10T05:00:00.000Z");
    expect(expiredLockDeadline(after).getTime()).toBe(after.getTime() + 2 * DAY_MS);
    expect(expiredLockDeadline(now).getTime()).toBe(now.getTime() + 7 * DAY_MS);
  });

  it("kỳ kết thúc SAU mốc: đúng 2 ngày thì CHƯA ngủ (so sánh chặt, khớp expiryLocked dùng '>'), quá 1 ms là ngủ", () => {
    const periodEnd = new Date("2027-02-10T05:00:00.000Z");
    const deadline = expiredLockDeadline(periodEnd);
    expect(matchesPastGrace(periodEnd, new Date(deadline.getTime() - DAY_MS))).toBe(false); // mới 1 ngày
    expect(matchesPastGrace(periodEnd, deadline)).toBe(false);
    expect(matchesPastGrace(periodEnd, new Date(deadline.getTime() + 1))).toBe(true);
  });

  it("kỳ kết thúc TRƯỚC mốc: quá 2 ngày vẫn CHƯA ngủ, phải quá 7 ngày — kể cả khi 'bây giờ' đã sau mốc", () => {
    const periodEnd = new Date("2026-12-30T05:00:00.000Z");
    expect(matchesPastGrace(periodEnd, new Date(periodEnd.getTime() + 4 * DAY_MS))).toBe(false); // 03/01/2027
    expect(matchesPastGrace(periodEnd, new Date(periodEnd.getTime() + 7 * DAY_MS))).toBe(false);
    expect(matchesPastGrace(periodEnd, new Date(periodEnd.getTime() + 7 * DAY_MS + 1))).toBe(true);
  });

  it("điều kiện Prisma và mốc khóa trên màn khách là MỘT phép tính — quét từng giờ quanh mốc hiệu lực", () => {
    const HOUR = 3_600_000;
    for (let endH = -24 * 9; endH <= 24 * 9; endH += 7) {
      const periodEnd = new Date(EXPIRED_GRACE_CHANGE_AT.getTime() + endH * HOUR);
      for (let ageH = 0; ageH <= 24 * 9; ageH += 5) {
        const at = new Date(periodEnd.getTime() + ageH * HOUR);
        expect(matchesPastGrace(periodEnd, at)).toBe(at.getTime() > expiredLockDeadline(periodEnd).getTime());
      }
    }
  });

  it("chưa hết hạn thì không bao giờ khớp", () => {
    expect(matchesPastGrace(new Date("2027-05-01T00:00:00.000Z"), new Date("2027-04-30T00:00:00.000Z"))).toBe(false);
  });
});

describe("hibernateChannelData / wakeChannelData", () => {
  it("đặt cờ = ghi hibernatedAt + đẩy MỌI tầng (nhanh/giờ/ads/xung) về 2100", () => {
    const d = hibernateChannelData(now);
    expect(d.hibernatedAt).toBe(now);
    expect(d.nextFastSyncAt).toBe(HIBERNATE_FAR_FUTURE);
    expect(d.nextHourlySyncAt).toBe(HIBERNATE_FAR_FUTURE);
    expect(d.nextAdsSyncAt).toBe(HIBERNATE_FAR_FUTURE);
    expect(d.nextAdsPulseAt).toBe(HIBERNATE_FAR_FUTURE);
    expect(HIBERNATE_FAR_FUTURE.getUTCFullYear()).toBe(2100);
  });

  it("không tầng nào bị để null — null nghĩa là 'chưa chạy bao giờ → quét ngay' trong tick()", () => {
    const d = hibernateChannelData(now) as Record<string, unknown>;
    for (const k of ["nextFastSyncAt", "nextHourlySyncAt", "nextAdsSyncAt", "nextAdsPulseAt"]) {
      expect(d[k]).not.toBeNull();
      expect(d[k]).not.toBeUndefined();
    }
  });

  it("đánh thức = xóa cờ, mọi tầng đến hạn ngay, nhịp về gốc; KHÔNG đụng mốc nước", () => {
    const d = wakeChannelData(now);
    expect(d.hibernatedAt).toBeNull();
    expect(d.nextFastSyncAt).toBe(now);
    expect(d.nextHourlySyncAt).toBe(now);
    expect(d.nextAdsSyncAt).toBe(now);
    expect(d.nextAdsPulseAt).toBe(now);
    expect(d.syncBackoffLevel).toBe(0);
    expect("ordersWatermarkAt" in d).toBe(false);
    expect("ordersCatchupBeforeAt" in d).toBe(false);
  });
});

describe("isHibernated", () => {
  it("theo cột hibernatedAt", () => {
    expect(isHibernated({ hibernatedAt: now })).toBe(true);
    expect(isHibernated({ hibernatedAt: null })).toBe(false);
    expect(isHibernated(null)).toBe(false);
    expect(isHibernated(undefined)).toBe(false);
  });
});

describe("điều kiện lọc", () => {
  it("awakeChannelsWhere: chỉ gian sàn thật, ACTIVE, chưa có cờ, của đúng các chủ", () => {
    const w = awakeChannelsWhere(["u1", "u2"]);
    expect(w).toEqual({
      userId: { in: ["u1", "u2"] },
      status: "ACTIVE",
      hibernatedAt: null,
      channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
    });
  });

  it("hibernationCandidatesWhere: kỳ hạn < mốc, chủ không phải điều hành nền tảng, còn gian thức", () => {
    const w = hibernationCandidatesWhere(now);
    expect(w.OR).toEqual(pastExpiredGraceWhere(now).OR);
    expect(w.user).toMatchObject({ isPlatformAdmin: false });
    expect((w.user as { channels: unknown }).channels).toEqual({
      some: {
        status: "ACTIVE",
        hibernatedAt: null,
        channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
      },
    });
    // Không lọc theo status thuê bao: CANCELLED/EXPIRED có kỳ hạn cũng ngủ (cùng cách
    // suy `expired` của getOwnerPlanState); khách cũ không có dòng thì không bao giờ khớp.
    expect("status" in w).toBe(false);
  });
});

describe("thức lại → mốc nước tự vét bù, có trần", () => {
  it("trần vét bù = WATERMARK_FLOOR_DAYS (90) — số tự chọn, trùng trần nạp lịch sử gian mới", () => {
    expect(WAKE_CATCHUP_MAX_DAYS).toBe(WATERMARK_FLOOR_DAYS);
    expect(WAKE_CATCHUP_MAX_DAYS).toBe(90);
  });

  it("ngủ 20 ngày: lượt đầu đọc từ mốc cũ − OVERLAP tới now (chế độ advance)", () => {
    const slept = new Date(now.getTime() - 20 * DAY_MS);
    const plan = planOrderWindow({ ordersWatermarkAt: slept, ordersCatchupBeforeAt: null }, now.getTime(), undefined);
    expect(plan.mode).toBe("advance");
    expect(plan.fromSec).toBeLessThanOrEqual(Math.floor(slept.getTime() / 1000));
    expect(plan.toSec).toBe(Math.floor(now.getTime() / 1000));
  });

  it("ngủ 200 ngày: cửa sổ bị kẹp ở sàn 90 ngày, không quét xa hơn", () => {
    const slept = new Date(now.getTime() - 200 * DAY_MS);
    const plan = planOrderWindow({ ordersWatermarkAt: slept, ordersCatchupBeforeAt: null }, now.getTime(), undefined);
    expect(plan.fromSec).toBe(Math.floor(now.getTime() / 1000) - WATERMARK_FLOOR_DAYS * 86_400);
  });
});
