// Hàm thuần của lịch quét theo gian (12/09): bậc giãn nhịp, jitter, tầng đến hạn,
// vai tiến trình. Không chạm DB / API sàn.
import { afterEach, describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { adsInOrderSync, dueTiers, nextFastSchedule, withJitter } from "../order-auto-sync";
import { nextPulseDelayMin } from "../ads-tiers";
import { ADS_CADENCE } from "../../config/ads-cadence";
import { resolveHubsellRole } from "../index";
import { HISTORY_BACKFILL_MAX_ATTEMPTS, historyBackfillVerdict } from "../../services/sync-schedule";

const cadence = { baseMin: 10, maxMin: 60 };
const noJitter = () => 0.5; // rand=0.5 → factor 1.0

describe("nextFastSchedule — giãn nhịp gian im ắng", () => {
  it("có biến động → về bậc 0, đúng nhịp gốc", () => {
    const r = nextFastSchedule(3, true, cadence, noJitter);
    expect(r.level).toBe(0);
    expect(r.delayMs).toBe(10 * 60 * 1000);
  });

  it("không biến động → bậc +1, nhịp ×2 (10' → 20' → 40')", () => {
    expect(nextFastSchedule(0, false, cadence, noJitter)).toEqual({ level: 1, delayMs: 20 * 60 * 1000 });
    expect(nextFastSchedule(1, false, cadence, noJitter)).toEqual({ level: 2, delayMs: 40 * 60 * 1000 });
  });

  it("chạm trần 60' thì kẹp ở trần, bậc không phình vô hạn", () => {
    const a = nextFastSchedule(2, false, cadence, noJitter);
    expect(a.delayMs).toBe(60 * 60 * 1000);
    const b = nextFastSchedule(a.level, false, cadence, noJitter);
    expect(b.delayMs).toBe(60 * 60 * 1000);
    expect(b.level).toBe(a.level);
  });

  it("trần bằng nhịp gốc (AUTO_SYNC_MAX_MINUTES=AUTO_SYNC_MINUTES) → không bao giờ giãn", () => {
    const r = nextFastSchedule(0, false, { baseMin: 10, maxMin: 10 }, noJitter);
    expect(r.delayMs).toBe(10 * 60 * 1000);
    expect(r.level).toBe(0);
  });
});

describe("withJitter", () => {
  it("dao động trong ±15%", () => {
    expect(withJitter(1000, () => 0)).toBe(850);
    expect(withJitter(1000, () => 1)).toBe(1150);
    expect(withJitter(1000, () => 0.5)).toBe(1000);
  });
});

describe("dueTiers", () => {
  const now = Date.parse("2026-09-12T10:00:00Z");
  const all = { nextFastSyncAt: null, nextHourlySyncAt: null, nextAdsSyncAt: null, nextAdsPulseAt: null };
  it("null = chưa từng chạy = đến hạn mọi tầng (đường lui ADS_LANE=0: vòng đơn nhặt cả ads)", () => {
    expect(dueTiers(all, now, true)).toEqual({ fast: true, hourly: true, ads: true, pulse: true });
  });
  it("chỉ tầng có hạn ≤ now mới đến hạn", () => {
    expect(
      dueTiers(
        {
          nextFastSyncAt: new Date(now + 60_000),
          nextHourlySyncAt: new Date(now),
          nextAdsSyncAt: new Date(now + 1),
          nextAdsPulseAt: new Date(now - 1),
        },
        now,
        true
      )
    ).toEqual({ fast: false, hourly: true, ads: false, pulse: true });
  });
  it("LÁT 1 (19/10): làn Ads riêng đang chạy → vòng đơn KHÔNG nhận hai tầng ads dù đến hạn", () => {
    expect(dueTiers(all, now, false)).toEqual({ fast: true, hourly: true, ads: false, pulse: false });
  });
  it("mặc định = theo ADS_LANE (bật ở test này → ads không về vòng đơn)", () => {
    expect(adsInOrderSync()).toBe(false);
    expect(dueTiers(all, now)).toEqual({ fast: true, hourly: true, ads: false, pulse: false });
  });
});

describe("resolveHubsellRole", () => {
  const prev = process.env.HUBSELL_ROLE;
  afterEach(() => {
    if (prev === undefined) delete process.env.HUBSELL_ROLE;
    else process.env.HUBSELL_ROLE = prev;
  });
  it("mặc định all; nhận web/worker; giá trị lạ → all", () => {
    delete process.env.HUBSELL_ROLE;
    expect(resolveHubsellRole()).toBe("all");
    process.env.HUBSELL_ROLE = " Worker ";
    expect(resolveHubsellRole()).toBe("worker");
    process.env.HUBSELL_ROLE = "web";
    expect(resolveHubsellRole()).toBe("web");
    process.env.HUBSELL_ROLE = "banana";
    expect(resolveHubsellRole()).toBe("all");
  });
});

describe("nextPulseDelayMin — hạn xung ads (tầng A)", () => {
  const base = { channelName: ChannelName.SHOPEE, adsReady: true, liveCampaigns: 3, spentRecently: true, foundNew: false };
  it("đang tiêu tiền → PULSE_MIN (Shopee 30')", () => {
    expect(nextPulseDelayMin(base)).toBe(ADS_CADENCE.PULSE_MIN);
  });
  it("Lazada đang tiêu tiền → PULSE_LAZADA_MIN (60' tới khi có quota)", () => {
    expect(nextPulseDelayMin({ ...base, channelName: ChannelName.LAZADA })).toBe(ADS_CADENCE.PULSE_LAZADA_MIN);
  });
  it("có campaign chạy nhưng 2 ngày không chi → giãn PULSE_IDLE_MIN", () => {
    expect(nextPulseDelayMin({ ...base, spentRecently: false })).toBe(ADS_CADENCE.PULSE_IDLE_MIN);
  });
  it("không campaign chạy, không thấy mới → xung nhẹ PULSE_NO_CAMPAIGN_MIN", () => {
    expect(nextPulseDelayMin({ ...base, liveCampaigns: 0, spentRecently: false })).toBe(ADS_CADENCE.PULSE_NO_CAMPAIGN_MIN);
  });
  it("vừa thấy campaign mới → về nhịp gốc ngay dù DB chưa có campaign chạy", () => {
    expect(nextPulseDelayMin({ ...base, liveCampaigns: 0, spentRecently: false, foundNew: true })).toBe(ADS_CADENCE.PULSE_MIN);
  });
  it("chưa ủy quyền Ads API → xung nhẹ, không gọi sàn", () => {
    expect(nextPulseDelayMin({ ...base, adsReady: false })).toBe(ADS_CADENCE.PULSE_NO_CAMPAIGN_MIN);
  });
  it("SỰ CỐ 14/09: còn campaign do Hubsell tạm dừng → giữ PULSE_MIN dù 0 campaign chạy (để tự bật lại / thấy người bật lại)", () => {
    expect(
      nextPulseDelayMin({ ...base, liveCampaigns: 0, spentRecently: false, hubsellPaused: true })
    ).toBe(ADS_CADENCE.PULSE_MIN);
  });
});

// 21/12/2026 — lượt nạp lịch sử gian mới đọc đơn CHƯA ĐỦ mà vẫn hạ cờ → không lượt
// nào đọc lại, gian thiếu đơn lặng lẽ (docs/DONG-BO-GIAI-DOAN-3.md mục 9).
describe("historyBackfillVerdict — lượt nạp lịch sử: hạ cờ chưa, bộ đếm về 0 chưa", () => {
  it("đơn + đối soát không lỗi, đọc đủ → xong, hạ cờ, bộ đếm về 0", () => {
    expect(historyBackfillVerdict({ ordersOk: true, settlementsOk: true, ordersTruncated: false })).toEqual({
      done: true,
      resetAttempts: true,
    });
  });
  it("đọc đơn CHƯA ĐỦ → KHÔNG hạ cờ dù không lỗi gì, bộ đếm KHÔNG về 0", () => {
    expect(historyBackfillVerdict({ ordersOk: true, settlementsOk: true, ordersTruncated: true })).toEqual({
      done: false,
      resetAttempts: false,
    });
  });
  it("lỗi đơn hoặc lỗi đối soát (token hỏng, sàn chập chờn) → như cũ: giữ cờ, bộ đếm về 0, thử lại mãi", () => {
    expect(historyBackfillVerdict({ ordersOk: false, settlementsOk: true, ordersTruncated: false })).toEqual({
      done: false,
      resetAttempts: true,
    });
    expect(historyBackfillVerdict({ ordersOk: true, settlementsOk: false, ordersTruncated: false })).toEqual({
      done: false,
      resetAttempts: true,
    });
  });
  it("chưa đủ + đối soát lỗi → vẫn tính là lượt chưa đủ (bộ đếm không về 0)", () => {
    expect(historyBackfillVerdict({ ordersOk: true, settlementsOk: false, ordersTruncated: true })).toEqual({
      done: false,
      resetAttempts: false,
    });
  });

  // Mô phỏng đúng hai câu của processChannel: lúc nhặt gian tăng bộ đếm (quá trần
  // thì bỏ cuộc, hạ cờ); lúc xong lượt đưa về 0 nếu verdict cho phép.
  function runs(outcomes: { ordersOk: boolean; settlementsOk: boolean; ordersTruncated: boolean }[]) {
    let attempts = 0;
    let pending = true;
    let ran = 0;
    let gaveUp = false;
    for (let pick = 0; pending && pick < 50; pick++) {
      const attempt = attempts + 1;
      if (attempt > HISTORY_BACKFILL_MAX_ATTEMPTS) {
        pending = false;
        gaveUp = true;
        break;
      }
      attempts = attempt;
      const v = historyBackfillVerdict(outcomes[Math.min(ran, outcomes.length - 1)]);
      ran++;
      if (v.done) pending = false;
      if (v.resetAttempts) attempts = 0;
    }
    return { ran, gaveUp, pending };
  }
  const full = { ordersOk: true, settlementsOk: true, ordersTruncated: false };
  const cut = { ordersOk: true, settlementsOk: true, ordersTruncated: true };

  it("sàn cứ trả chưa đủ mãi → nạp lại đúng HISTORY_BACKFILL_MAX_ATTEMPTS lượt rồi bỏ cuộc, KHÔNG lặp vô hạn", () => {
    expect(runs([cut])).toEqual({ ran: HISTORY_BACKFILL_MAX_ATTEMPTS, gaveUp: true, pending: false });
  });
  it("lượt đầu chưa đủ, lượt hai đủ → hạ cờ ở lượt hai, không bỏ cuộc", () => {
    expect(runs([cut, full])).toEqual({ ran: 2, gaveUp: false, pending: false });
  });
  it("đủ ngay lượt đầu → một lượt", () => {
    expect(runs([full])).toEqual({ ran: 1, gaveUp: false, pending: false });
  });
});
