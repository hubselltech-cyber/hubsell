import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import {
  cashFlowFreshMs,
  DEFAULT_CASH_FLOW_FRESH_MINUTES,
  isWalletFresh,
  parseAutoFlag,
  splitByFreshness,
  type WalletSyncMarks,
} from "../cash-flow-freshness";

const NOW = Date.parse("2026-12-04T08:00:00Z");
const FRESH = 10 * 60_000;
const minsAgo = (m: number) => new Date(NOW - m * 60_000);

function ch(name: ChannelName, walletMin: number | null, pendingMin: number | null): WalletSyncMarks & { id: string } {
  return {
    id: `${name}-${walletMin}-${pendingMin}`,
    channelName: name,
    walletBalanceSyncedAt: walletMin == null ? null : minsAgo(walletMin),
    pendingIncomeSyncedAt: pendingMin == null ? null : minsAgo(pendingMin),
  };
}

describe("isWalletFresh — gian vừa đồng bộ thì không gọi sàn lại", () => {
  it("cả hai mốc trong 10 phút → vừa đồng bộ", () => {
    expect(isWalletFresh(ch(ChannelName.SHOPEE, 3, 2), NOW, FRESH)).toBe(true);
    expect(isWalletFresh(ch(ChannelName.TIKTOK, 9, 9), NOW, FRESH)).toBe(true);
  });

  it("đúng mốc 10 phút là hết tươi (so < chứ không ≤)", () => {
    expect(isWalletFresh(ch(ChannelName.SHOPEE, 10, 1), NOW, FRESH)).toBe(false);
  });

  it("MỘT mốc cũ là phải kéo — không lấy mốc mới che mốc cũ", () => {
    expect(isWalletFresh(ch(ChannelName.SHOPEE, 45, 1), NOW, FRESH)).toBe(false); // ví cũ
    expect(isWalletFresh(ch(ChannelName.TIKTOK, 1, 45), NOW, FRESH)).toBe(false); // chưa thanh toán cũ
  });

  it("thiếu mốc = chưa đủ bằng chứng → kéo (Shopee 30 ngày không giao dịch ví không có mốc ví)", () => {
    expect(isWalletFresh(ch(ChannelName.SHOPEE, null, 1), NOW, FRESH)).toBe(false);
    expect(isWalletFresh(ch(ChannelName.TIKTOK, 1, null), NOW, FRESH)).toBe(false);
    expect(isWalletFresh(ch(ChannelName.SHOPEE, null, null), NOW, FRESH)).toBe(false);
  });

  it("Lazada không có mốc đồng bộ ví → luôn kéo, kể cả khi hai cột tình cờ có giá trị", () => {
    expect(isWalletFresh(ch(ChannelName.LAZADA, 1, 1), NOW, FRESH)).toBe(false);
  });

  it("ngưỡng 0 = tắt luật", () => {
    expect(isWalletFresh(ch(ChannelName.SHOPEE, 0, 0), NOW, 0)).toBe(false);
  });

  it("mốc ở tương lai (lệch đồng hồ) vẫn coi là tươi, không ném lỗi", () => {
    expect(isWalletFresh(ch(ChannelName.TIKTOK, -1, -1), NOW, FRESH)).toBe(true);
  });
});

describe("splitByFreshness", () => {
  const fresh = ch(ChannelName.SHOPEE, 2, 2);
  const stale = ch(ChannelName.TIKTOK, 50, 50);
  const lazada = ch(ChannelName.LAZADA, null, null);

  it("lượt tự động: bỏ gian tươi, kéo gian cũ + Lazada, giữ thứ tự", () => {
    const r = splitByFreshness([fresh, stale, lazada], { nowMs: NOW, freshMs: FRESH, force: false });
    expect(r.pull).toEqual([stale, lazada]);
    expect(r.skip).toEqual([fresh]);
  });

  it("bấm Làm mới (force): kéo đủ mọi gian như trước", () => {
    const r = splitByFreshness([fresh, stale, lazada], { nowMs: NOW, freshMs: FRESH, force: true });
    expect(r.pull).toEqual([fresh, stale, lazada]);
    expect(r.skip).toEqual([]);
  });

  it("mọi gian đều tươi → không kéo gian nào", () => {
    const r = splitByFreshness([fresh, ch(ChannelName.TIKTOK, 1, 1)], { nowMs: NOW, freshMs: FRESH, force: false });
    expect(r.pull).toEqual([]);
    expect(r.skip).toHaveLength(2);
  });

  it("không có gian nào", () => {
    expect(splitByFreshness([], { nowMs: NOW, freshMs: FRESH, force: false })).toEqual({ pull: [], skip: [] });
  });
});

describe("cashFlowFreshMs — đọc env", () => {
  it("không đặt / rỗng / sai → mặc định 10 phút", () => {
    const def = DEFAULT_CASH_FLOW_FRESH_MINUTES * 60_000;
    expect(cashFlowFreshMs({})).toBe(def);
    expect(cashFlowFreshMs({ CASH_FLOW_FRESH_MINUTES: " " })).toBe(def);
    expect(cashFlowFreshMs({ CASH_FLOW_FRESH_MINUTES: "abc" })).toBe(def);
    expect(cashFlowFreshMs({ CASH_FLOW_FRESH_MINUTES: "-5" })).toBe(def);
  });

  it("0 = tắt (đường lui); số khác = số phút", () => {
    expect(cashFlowFreshMs({ CASH_FLOW_FRESH_MINUTES: "0" })).toBe(0);
    expect(cashFlowFreshMs({ CASH_FLOW_FRESH_MINUTES: "30" })).toBe(30 * 60_000);
  });
});

describe("parseAutoFlag", () => {
  it("chỉ các giá trị bật rõ ràng mới là lượt tự động; thiếu cờ (app / tab cũ) = kéo đủ", () => {
    for (const v of [true, 1, "1", "true"]) expect(parseAutoFlag(v)).toBe(true);
    for (const v of [undefined, null, "", "0", "false", 0, false, "yes", {}, ["1"]]) expect(parseAutoFlag(v)).toBe(false);
  });
});
