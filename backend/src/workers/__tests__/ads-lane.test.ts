// Hàm thuần của LÀN ADS RIÊNG (lát 1 "tách khoang" + lát 2 "cách ly theo gian",
// docs/ADS-NHIP-CANH-BAO.md mục 13, 19/10/2026). Không chạm DB / API sàn.
import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { adsCandidateOrder, adsCandidateWhere, DEFER_MIN_MS, dueAdsTiers, nextAdsSchedule, nextBackoffLevel, pulseResumeFrom, shopBackoffMs } from "../ads-lane";
import { deferFloorMs, todayCovered } from "../ads-tiers";
import { ADS_CADENCE } from "../../config/ads-cadence";

const noJitter = () => 0.5; // rand=0.5 → factor 1.0
const now = Date.parse("2026-10-19T10:00:00Z");
const MIN = 60_000;
const ok = { synced: true, rateLimited: null } as const;
const quiet = { synced: false, rateLimited: null } as const;

describe("dueAdsTiers", () => {
  it("null = chưa từng chạy = đến hạn cả xung lẫn lịch sử", () => {
    expect(dueAdsTiers({ nextAdsSyncAt: null, nextAdsPulseAt: null }, now)).toEqual({ history: true, pulse: true });
  });
  it("chỉ tầng có hạn ≤ now", () => {
    expect(dueAdsTiers({ nextAdsSyncAt: new Date(now + 1), nextAdsPulseAt: new Date(now) }, now)).toEqual({
      history: false,
      pulse: true,
    });
  });
});

describe("adsCandidateWhere — điều kiện nhặt vé của làn", () => {
  const stale = new Date(now - 30 * MIN);
  it("chỉ 3 sàn, ACTIVE, có token, không ngủ đông; vé riêng adsLockedAt (không đụng syncLockedAt của vòng đơn)", () => {
    const w = adsCandidateWhere(new Date(now), stale, []);
    expect(w.channelName.in).toEqual([ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK]);
    expect(w.status).toBe("ACTIVE");
    expect(w.hibernatedAt).toBeNull();
    expect(JSON.stringify(w)).not.toContain("syncLockedAt");
    expect(w.AND[0]).toEqual({ OR: [{ adsLockedAt: null }, { adsLockedAt: { lt: stale } }] });
  });
  it("LÁT 2: gian đang lùi riêng (adsBackoffUntil > now) không được nhặt", () => {
    const w = adsCandidateWhere(new Date(now), stale, []);
    expect(w.AND[1]).toEqual({ OR: [{ adsBackoffUntil: null }, { adsBackoffUntil: { lte: new Date(now) } }] });
  });
  it("đến hạn = xung null / xung ≤ now / lịch sử ≤ now — KHÔNG có tầng nhanh hay tầng giờ", () => {
    const w = adsCandidateWhere(new Date(now), stale, []);
    const s = JSON.stringify(w.AND[2]);
    expect(s).toContain("nextAdsPulseAt");
    expect(s).toContain("nextAdsSyncAt");
    expect(s).not.toContain("nextFastSyncAt");
    expect(s).not.toContain("nextHourlySyncAt");
  });
  it("gian đang chạy trong tiến trình bị loại; danh sách rỗng thì không thêm điều kiện id", () => {
    expect(adsCandidateWhere(new Date(now), stale, ["a", "b"]).id).toEqual({ notIn: ["a", "b"] });
    expect("id" in adsCandidateWhere(new Date(now), stale, [])).toBe(false);
  });
});

describe("shopBackoffMs / nextBackoffLevel — lùi riêng của gian (lát 2)", () => {
  it("bậc 0 = 15', bậc 1 = 30', bậc 2 = 60', bậc 3+ kẹp trần 120'", () => {
    expect(shopBackoffMs(0, noJitter)).toBe(15 * MIN);
    expect(shopBackoffMs(1, noJitter)).toBe(30 * MIN);
    expect(shopBackoffMs(2, noJitter)).toBe(60 * MIN);
    expect(shopBackoffMs(3, noJitter)).toBe(120 * MIN);
    expect(shopBackoffMs(9, noJitter)).toBe(120 * MIN);
  });
  it("có xáo trộn ±15 % để các gian không cùng thức dậy", () => {
    expect(shopBackoffMs(0, () => 0)).toBe(Math.round(15 * MIN * 0.85));
    expect(shopBackoffMs(0, () => 1)).toBe(Math.round(15 * MIN * 1.15));
  });
  it("bậc +1 mỗi lần 429, không phình quá bậc đã chạm trần (log2(120/15) = 3)", () => {
    expect(nextBackoffLevel(0)).toBe(1);
    expect(nextBackoffLevel(2)).toBe(3);
    expect(nextBackoffLevel(3)).toBe(3);
    expect(nextBackoffLevel(-5)).toBe(1);
  });
});

describe("nextAdsSchedule — ghi lịch sau một lượt", () => {
  it("xung xong → hạn xung = now + delayMin, kéo được số → lastAdsSyncAt; không chạy lịch sử → không đụng nextAdsSyncAt", () => {
    const r = nextAdsSchedule({ pulse: { delayMin: 30, synced: true }, history: null, historyRan: false }, now, noJitter);
    expect(r.adsLockedAt).toBeNull();
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 30 * MIN);
    expect(r.lastAdsSyncAt?.getTime()).toBe(now);
    expect(r.nextAdsSyncAt).toBeUndefined();
    expect(r.adsBackfillPending).toBeUndefined();
    expect(r.adsBackoffLevel).toBeUndefined(); // bậc 0 sẵn, không ghi thừa
  });
  it("lịch sử chạy (dù hỏng) → hạn lịch sử = now + FULL_HOURS; chỉ khi kéo được số mới hạ cờ backfill", () => {
    const bad = nextAdsSchedule({ pulse: null, history: quiet, historyRan: true }, now, noJitter);
    expect(bad.nextAdsSyncAt?.getTime()).toBe(now + ADS_CADENCE.FULL_HOURS * 3_600_000);
    expect(bad.adsBackfillPending).toBeUndefined();
    expect(bad.lastAdsSyncAt).toBeUndefined();
    const good = nextAdsSchedule({ pulse: null, history: ok, historyRan: true }, now, noJitter);
    expect(good.adsBackfillPending).toBe(false);
    expect(good.lastAdsSyncAt?.getTime()).toBe(now);
  });
  it("cầu dao APP đang đóng → chỉ lùi hạn xung như cũ, KHÔNG đổi bậc của gian (không phải lỗi của gian)", () => {
    const r = nextAdsSchedule(
      { pulse: { delayMin: 30, synced: false, rateLimited: "app" }, history: null, historyRan: false, backoffLevel: 1 },
      now,
      noJitter
    );
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 30 * MIN);
    expect(r.lastAdsSyncAt).toBeUndefined();
    expect(r.adsBackoffLevel).toBeUndefined();
    expect(r.adsBackoffUntil).toBeUndefined();
  });
  it("LÁT 2: xung dính 429 tầng shop → gian lùi riêng 15' ở bậc 0, bậc ghi DB thành 1, hạn xung đẩy tới hết lùi", () => {
    const r = nextAdsSchedule(
      { pulse: { delayMin: 15, synced: false, rateLimited: "shop" }, history: null, historyRan: false, backoffLevel: 0 },
      now,
      noJitter
    );
    expect(r.adsBackoffLevel).toBe(1);
    expect(r.adsBackoffUntil?.getTime()).toBe(now + 15 * MIN);
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 15 * MIN);
    expect(r.lastAdsSyncAt).toBeUndefined();
  });
  it("LÁT 2: lần 429 thứ hai liên tiếp (bậc 1) → lùi 30', bậc 2; hạn xung không ngắn hơn hạn lùi", () => {
    const r = nextAdsSchedule(
      { pulse: { delayMin: 15, synced: false, rateLimited: "shop" }, history: null, historyRan: false, backoffLevel: 1 },
      now,
      noJitter
    );
    expect(r.adsBackoffLevel).toBe(2);
    expect(r.adsBackoffUntil?.getTime()).toBe(now + 30 * MIN);
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 30 * MIN);
  });
  it("LÁT 2: lịch sử dính 429 tầng shop (xung OK) → vẫn lùi riêng; hạn xung = max(hạn xung thường, hết lùi)", () => {
    const r = nextAdsSchedule(
      {
        pulse: { delayMin: 120, synced: true },
        history: { synced: false, rateLimited: "shop" },
        historyRan: true,
        backoffLevel: 0,
      },
      now,
      noJitter
    );
    expect(r.adsBackoffLevel).toBe(1);
    expect(r.adsBackoffUntil?.getTime()).toBe(now + 15 * MIN);
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 120 * MIN);
    expect(r.nextAdsSyncAt?.getTime()).toBe(now + ADS_CADENCE.FULL_HOURS * 3_600_000);
    expect(r.lastAdsSyncAt?.getTime()).toBe(now); // xung vẫn kéo được số
  });
  it("LÁT 2: gian đang bậc 2 mà lượt này kéo được số, không bị chặn → bậc về 0, hết lùi", () => {
    const r = nextAdsSchedule(
      { pulse: { delayMin: 30, synced: true }, history: null, historyRan: false, backoffLevel: 2 },
      now,
      noJitter
    );
    expect(r.adsBackoffLevel).toBe(0);
    expect(r.adsBackoffUntil).toBeNull();
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 30 * MIN);
  });
  it("LÁT 2: gian đang lùi mà lượt này không kéo được số cũng không bị chặn (lỗi khác) → giữ nguyên bậc", () => {
    const r = nextAdsSchedule(
      { pulse: { delayMin: 120, synced: false }, history: null, historyRan: false, backoffLevel: 2 },
      now,
      noJitter
    );
    expect(r.adsBackoffLevel).toBeUndefined();
    expect(r.adsBackoffUntil).toBeUndefined();
  });
  it("luôn nhả vé adsLockedAt", () => {
    expect(nextAdsSchedule({ pulse: null, history: null, historyRan: false }, now, noJitter)).toEqual({ adsLockedAt: null });
  });
});

describe("config lát 1 + 2 (bảng 13.4 — số tự chọn, đọc env)", () => {
  it("mặc định: làn bật, 2 luồng, vé mồ côi 30 phút, tỷ lệ bão 0,2, lùi gian 15'→120', giãn lệnh tắt", () => {
    expect(ADS_CADENCE.LANE).toBe(true);
    expect(ADS_CADENCE.CONCURRENCY).toBe(2);
    expect(ADS_CADENCE.LOCK_STALE_MIN).toBe(30);
    expect(ADS_CADENCE.STORM_RATIO).toBe(0.2);
    expect(ADS_CADENCE.SHOP_BACKOFF_MIN).toBe(15);
    expect(ADS_CADENCE.SHOP_BACKOFF_MAX_MIN).toBe(120);
    expect(ADS_CADENCE.SHOP_CALL_GAP_SEC).toBe(0);
  });
});

describe("13.9 bước A — cổng gọi sàn bảo 'quay lại sau' (deferMs): xếp lại đúng ngần ấy, KHÔNG bậc, KHÔNG cầu dao", () => {
  const now = Date.UTC(2026, 9, 21, 15, 0, 0);
  const noJitter = () => 0.5;
  it("xung bị cổng hoãn 2,6 s → hạn xung = now + tối thiểu 1 phút (nhịp nhặt vé); bậc gian giữ nguyên dù đang bậc 1", () => {
    const r = nextAdsSchedule(
      { pulse: { delayMin: 30, synced: false, deferMs: 2_600 }, history: null, historyRan: false, backoffLevel: 1 },
      now,
      noJitter
    );
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + DEFER_MIN_MS);
    expect(r.adsBackoffLevel).toBeUndefined();
    expect(r.adsBackoffUntil).toBeUndefined();
    expect(r.lastAdsSyncAt).toBeUndefined();
  });
  it("cổng bảo chờ 20 phút (mã cứng theo app) → hạn xung = now + 20 phút, không phải 30 phút của nhịp thường", () => {
    const r = nextAdsSchedule({ pulse: { delayMin: 30, synced: false, deferMs: 20 * 60_000 }, history: null, historyRan: false }, now, noJitter);
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 20 * 60_000);
  });
  it("lịch sử bị cổng hoãn → hạn lịch sử = now + chờ (≥ 1 phút), KHÔNG đợi 6 giờ; không hạ cờ backfill", () => {
    const r = nextAdsSchedule(
      { pulse: null, history: { synced: false, rateLimited: null, deferMs: 90_000 }, historyRan: true },
      now,
      noJitter
    );
    expect(r.nextAdsSyncAt?.getTime()).toBe(now + 90_000);
    expect(r.adsBackfillPending).toBeUndefined();
    expect(r.adsBackoffLevel).toBeUndefined();
  });
  it("không deferMs → nhịp như cũ (30' xung, 6 h lịch sử)", () => {
    const r = nextAdsSchedule({ pulse: { delayMin: 30, synced: true }, history: { synced: true, rateLimited: null }, historyRan: true }, now, noJitter);
    expect(r.nextAdsPulseAt?.getTime()).toBe(now + 30 * 60_000);
    expect(r.nextAdsSyncAt?.getTime()).toBe(now + 6 * 3_600_000);
  });
});

describe("13.9 bước B — làn nhặt theo lớp ưu tiên, xung ghi lớp về Channel", () => {
  it("thứ tự nhặt vé: adsPriority tăng dần trước, rồi gian chưa từng xung (null) trước, rồi hạn cũ nhất", () => {
    expect(adsCandidateOrder()).toEqual([{ adsPriority: "asc" }, { nextAdsPulseAt: { sort: "asc", nulls: "first" } }]);
  });
  it("xung Shopee trả priority → ghi adsPriority; xung Lazada/TikTok không trả → không đụng cột", () => {
    const now = Date.UTC(2026, 9, 21, 16, 0, 0);
    const r = nextAdsSchedule({ pulse: { delayMin: 30, synced: true, priority: 1 }, history: null, historyRan: false }, now, () => 0.5);
    expect(r.adsPriority).toBe(1);
    const n = nextAdsSchedule({ pulse: { delayMin: 60, synced: true }, history: null, historyRan: false }, now, () => 0.5);
    expect(n.adsPriority).toBeUndefined();
  });
});

describe("13.9 bước B — lịch sử theo lớp: lớp 3 (không chiến dịch) 24 h, lớp 1–2 FULL_HOURS", () => {
  it("gian lớp 3 chạy lịch sử xong → hạn lịch sử = now + FULL_HOURS_NO_CAMPAIGN; lớp 2 = now + FULL_HOURS; lớp xung vừa tính thắng cột cũ", () => {
    const now = Date.UTC(2026, 9, 21, 17, 0, 0);
    const noJitter = () => 0.5;
    const ok = { synced: true, rateLimited: null };
    const p3 = nextAdsSchedule({ pulse: null, history: ok, historyRan: true, priority: 3 }, now, noJitter);
    expect(p3.nextAdsSyncAt?.getTime()).toBe(now + ADS_CADENCE.FULL_HOURS_NO_CAMPAIGN * 3_600_000);
    const p2 = nextAdsSchedule({ pulse: null, history: ok, historyRan: true, priority: 2 }, now, noJitter);
    expect(p2.nextAdsSyncAt?.getTime()).toBe(now + ADS_CADENCE.FULL_HOURS * 3_600_000);
    const fresh = nextAdsSchedule({ pulse: { delayMin: 30, synced: true, priority: 2 }, history: ok, historyRan: true, priority: 3 }, now, noJitter);
    expect(fresh.nextAdsSyncAt?.getTime()).toBe(now + ADS_CADENCE.FULL_HOURS * 3_600_000);
    expect(fresh.adsPriority).toBe(2);
  });
});

describe("13.9 bước A2 (22/10/2026) — sàn 429 xếp lại ≥ 5', chạy tiếp từ bước dở", () => {
  const now = Date.UTC(2026, 9, 22, 2, 0, 0);
  const noJitter = () => 0.5;
  it("deferFloorMs: sàn 429 (rate_limit) chờ 60 s → tối thiểu 5'; chờ 12' → đúng 12'; chờ lượt GCRA (throttled) 90 s → đúng 90 s; mã cứng đúng waitMs", () => {
    expect(deferFloorMs("rate_limit", 60_000)).toBe(5 * MIN);
    expect(deferFloorMs("rate_limit", 12 * MIN)).toBe(12 * MIN);
    expect(deferFloorMs("throttled", 90_000)).toBe(90_000);
    expect(deferFloorMs("hard_app", 20 * MIN)).toBe(20 * MIN);
    expect(deferFloorMs("rate_limit", 1_000, 3)).toBe(3 * MIN);
  });
  it("xung dở ở bước 4 (cổng hoãn) → ghi adsPulseStep = 4 + mốc; xung xong → về 0 + xóa mốc; Lazada/TikTok không đụng cột", () => {
    const dở = nextAdsSchedule({ pulse: { delayMin: 30, synced: false, deferMs: 5 * MIN, resumeStep: 4 }, history: null, historyRan: false }, now, noJitter);
    expect(dở.adsPulseStep).toBe(4);
    expect(dở.adsPulseStepAt?.getTime()).toBe(now);
    expect(dở.nextAdsPulseAt?.getTime()).toBe(now + 5 * MIN);
    const xong = nextAdsSchedule({ pulse: { delayMin: 30, synced: true, resumeStep: 0 }, history: null, historyRan: false }, now, noJitter);
    expect(xong.adsPulseStep).toBe(0);
    expect(xong.adsPulseStepAt).toBeNull();
    const khác = nextAdsSchedule({ pulse: { delayMin: 60, synced: true }, history: null, historyRan: false }, now, noJitter);
    expect("adsPulseStep" in khác).toBe(false);
    // Dở ở bước 1 (chưa có số nào) → không có gì để chạy tiếp → xóa mốc.
    const b1 = nextAdsSchedule({ pulse: { delayMin: 30, synced: false, deferMs: 5 * MIN, resumeStep: 1 }, history: null, historyRan: false }, now, noJitter);
    expect(b1.adsPulseStep).toBe(0);
  });
  it("pulseResumeFrom: mốc dở 4' trước → chạy tiếp từ bước ghi; mốc 16' trước (quá TTL 15') → từ đầu; bước 0/1 → từ đầu", () => {
    expect(pulseResumeFrom({ adsPulseStep: 4, adsPulseStepAt: new Date(now - 4 * MIN) }, now)).toBe(4);
    expect(pulseResumeFrom({ adsPulseStep: 4, adsPulseStepAt: new Date(now - 16 * MIN) }, now)).toBeUndefined();
    expect(pulseResumeFrom({ adsPulseStep: 0, adsPulseStepAt: null }, now)).toBeUndefined();
    expect(pulseResumeFrom({ adsPulseStep: 1, adsPulseStepAt: new Date(now) }, now)).toBeUndefined();
    expect(pulseResumeFrom({ adsPulseStep: 3, adsPulseStepAt: new Date(now - 10 * MIN) }, now, 5)).toBeUndefined();
  });
  it("config A2: sàn 429 xếp lại 5', mốc dở tươi 15'", () => {
    expect(ADS_CADENCE.DEFER_AFTER_429_MIN).toBe(5);
    expect(ADS_CADENCE.PULSE_RESUME_TTL_MIN).toBe(15);
  });
});

// Mục 16 (23/12/2026): lượt lịch sử Shopee lấy được chi phí cấp gian nhưng HỎNG phần số từng chiến dịch từng làm xung
// ngay sau bỏ kéo số hôm nay (một cờ skipToday theo `synced`) → màn Quảng cáo hiện 0 đ cả buổi.
describe("todayCovered — xung chỉ bỏ đúng phần lượt lịch sử đã lấy đủ", () => {
  const partial = { synced: true, rateLimited: null, covered: { spend: true, perf: false } } as const;

  it("thiếu `covered` (Lazada / TikTok: một bước) lấy theo synced", () => {
    expect(todayCovered(ok)).toEqual({ spend: true, perf: true });
    expect(todayCovered(quiet)).toEqual({ spend: false, perf: false });
  });
  it("có `covered` thì theo đúng từng phần: chi phí về, số chiến dịch hỏng → xung phải kéo số chiến dịch", () => {
    expect(todayCovered(partial)).toEqual({ spend: true, perf: false });
    expect(todayCovered({ synced: true, covered: { spend: false, perf: true } })).toEqual({ spend: false, perf: true });
  });
  it("nextAdsSchedule không đổi vì `covered`: lượt thiếu một phần vẫn ghi mốc có số, hạn lịch sử kế và hạ cờ nạp lần đầu (cố ý — xem AdsHistoryResult.covered)", () => {
    const r = nextAdsSchedule({ pulse: null, history: partial, historyRan: true }, now, noJitter);
    expect(r.lastAdsSyncAt?.getTime()).toBe(now);
    expect(r.nextAdsSyncAt?.getTime()).toBe(now + ADS_CADENCE.FULL_HOURS * 60 * MIN);
    expect(r.adsBackfillPending).toBe(false);
  });
});
