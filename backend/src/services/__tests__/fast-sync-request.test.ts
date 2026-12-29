// Luật XIN QUÉT ĐƠN SỚM (lát 4b 29/12/2026) — phần thuần: một gian đứng ở đâu, bức tranh chung của các gian, câu trả
// lời khi tra không ra đơn, công tắc tắt gấp. Không chạm database. Kèm hàng rào chống tái phạm: đường tra mã không
// được gọi sàn trong request, không giữ mốc nghỉ trong RAM (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 4: K4, K5).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import {
  FAST_SYNC_MIN_GAP_MS,
  FAST_SYNC_STALE_MS,
  FAST_SYNC_WAIT_MS,
  fastSyncStanding,
  lastAskedAt,
  lookupMissMessage,
  scanRescueEnabled,
  summarizeFastSync,
  type FastSyncChannel,
} from "../fast-sync-request";

const NOW = new Date("2026-12-29T08:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const ch = (over: Partial<FastSyncChannel & { shopName: string }> = {}) => ({
  shopName: "Gian A",
  channelName: ChannelName.SHOPEE as ChannelName,
  status: "ACTIVE",
  refreshToken: "t",
  hibernatedAt: null,
  lastSyncAt: ago(30 * 60_000),
  syncFailCount: 0,
  fastSyncRequestedAt: null,
  fastSyncServedAt: null,
  ...over,
});

describe("fastSyncStanding — một gian đứng ở đâu", () => {
  it("gian không hỏi sàn được: quầy, đã ngắt, mất ủy quyền, ngủ đông", () => {
    expect(fastSyncStanding(ch({ channelName: ChannelName.OFFLINE }), NOW)).toBe("ineligible");
    expect(fastSyncStanding(ch({ status: "DISCONNECTED" }), NOW)).toBe("ineligible");
    expect(fastSyncStanding(ch({ refreshToken: null }), NOW)).toBe("ineligible");
    expect(fastSyncStanding(ch({ hibernatedAt: ago(1000) }), NOW)).toBe("ineligible");
    // Không hỏi được thì có mốc xin cũng không tính là đang chờ.
    expect(fastSyncStanding(ch({ status: "DISCONNECTED", fastSyncRequestedAt: ago(1000) }), NOW)).toBe("ineligible");
  });

  it("gian lâu chưa hỏi sàn → đáng xin; gian chưa từng đồng bộ cũng vậy", () => {
    expect(fastSyncStanding(ch(), NOW)).toBe("due");
    expect(fastSyncStanding(ch({ lastSyncAt: null }), NOW)).toBe("due");
  });

  it("đã có mốc xin: còn trong thời gian chờ → waiting; quá thời gian chờ → stuck; quá hạn treo → xét lại từ đầu", () => {
    expect(fastSyncStanding(ch({ fastSyncRequestedAt: ago(0) }), NOW)).toBe("waiting");
    expect(fastSyncStanding(ch({ fastSyncRequestedAt: ago(FAST_SYNC_WAIT_MS - 1) }), NOW)).toBe("waiting");
    expect(fastSyncStanding(ch({ fastSyncRequestedAt: ago(FAST_SYNC_WAIT_MS) }), NOW)).toBe("stuck");
    expect(fastSyncStanding(ch({ fastSyncRequestedAt: ago(FAST_SYNC_STALE_MS - 1) }), NOW)).toBe("stuck");
    expect(fastSyncStanding(ch({ fastSyncRequestedAt: ago(FAST_SYNC_STALE_MS) }), NOW)).toBe("due");
  });

  it("vừa hỏi sàn trong khoảng cách tối thiểu → không xin (theo lần đồng bộ thành công HOẶC lần đáp gần nhất)", () => {
    expect(fastSyncStanding(ch({ lastSyncAt: ago(FAST_SYNC_MIN_GAP_MS - 1) }), NOW)).toBe("recent");
    expect(fastSyncStanding(ch({ lastSyncAt: ago(FAST_SYNC_MIN_GAP_MS) }), NOW)).toBe("due");
    // Gian đang LỖI đồng bộ (lastSyncAt cũ) vẫn bị chặn nhờ mốc đáp — không hỏi sàn dồn dập khi sàn đang lỗi.
    const failing = ch({ lastSyncAt: ago(3 * 3600_000), syncFailCount: 4, fastSyncServedAt: ago(60_000) });
    expect(fastSyncStanding(failing, NOW)).toBe("recent");
    expect(lastAskedAt(failing)).toEqual(ago(60_000));
    expect(lastAskedAt(ch({ lastSyncAt: null }))).toBeNull();
  });

  it("các con số: khoảng cách 5 phút, chờ 120 giây, treo 15 phút (đổi số phải đổi cả tài liệu mục 13.8)", () => {
    expect([FAST_SYNC_MIN_GAP_MS, FAST_SYNC_WAIT_MS, FAST_SYNC_STALE_MS]).toEqual([300_000, 120_000, 900_000]);
  });
});

describe("summarizeFastSync — bức tranh chung của một lượt quét", () => {
  it("một gian đang chờ là cả lượt chờ; gian không hỏi được không tính", () => {
    const s = summarizeFastSync(
      [ch({ fastSyncRequestedAt: ago(5_000) }), ch({ lastSyncAt: ago(60_000) }), ch({ channelName: ChannelName.OFFLINE })],
      NOW
    );
    expect(s).toMatchObject({ pending: true, stuck: false, eligible: 2, recentAgoMs: 60_000, failing: [] });
  });

  it("gian vừa được ghi mốc ở chính lượt này coi là đang chờ", () => {
    const list = [ch(), ch({ lastSyncAt: ago(10_000) })];
    expect(summarizeFastSync(list, NOW).pending).toBe(false);
    expect(summarizeFastSync(list, NOW, new Set([0])).pending).toBe(true);
  });

  it("lấy lần hỏi sàn GẦN nhất; kể tên gian đang lỗi đồng bộ; worker chưa đáp thì báo stuck", () => {
    const s = summarizeFastSync(
      [
        ch({ lastSyncAt: ago(200_000) }),
        ch({ lastSyncAt: ago(40_000) }),
        ch({ shopName: "Gian lỗi", syncFailCount: 3, fastSyncRequestedAt: ago(FAST_SYNC_WAIT_MS + 1000) }),
      ],
      NOW
    );
    expect(s).toEqual({ pending: false, stuck: true, recentAgoMs: 40_000, failing: ["Gian lỗi"], eligible: 3 });
  });

  it("shop không có gian nào hỏi sàn được", () => {
    expect(summarizeFastSync([ch({ channelName: ChannelName.OFFLINE })], NOW)).toEqual({
      pending: false,
      stuck: false,
      recentAgoMs: null,
      failing: [],
      eligible: 0,
    });
  });
});

describe("lookupMissMessage — câu trả lời khi không ra đơn", () => {
  const base = { pending: false, stuck: false, recentAgoMs: null as number | null, failing: [] as string[], eligible: 1 };

  it("không có gì để hỏi sàn (quét nhiều, công tắc tắt, shop chỉ có gian quầy) → câu gọn như cũ", () => {
    expect(lookupMissMessage("ABC123", null)).toBe('Không tìm thấy đơn nào có mã "ABC123"');
    expect(lookupMissMessage("ABC123", { ...base, eligible: 0 })).toBe('Không tìm thấy đơn nào có mã "ABC123"');
  });

  it("đang hỏi sàn → nói rõ việc cần làm, để app bản cũ (chỉ in câu này) cũng dùng được", () => {
    const m = lookupMissMessage("ABC123", { ...base, pending: true });
    expect(m).toContain("đang hỏi lại sàn");
    expect(m).toContain("khoảng một phút nữa quét lại mã này");
  });

  it("worker chưa đáp → không nói dối là đã hỏi xong", () => {
    const m = lookupMissMessage("ABC123", { ...base, stuck: true, recentAgoMs: 1000 }, { asked: true });
    expect(m).toContain("chưa hỏi xong");
    expect(m).not.toContain("đã hỏi lại sàn");
  });

  it("gian đang lỗi kết nối → kể tên gian, không nói đã hỏi", () => {
    const m = lookupMissMessage("ABC123", { ...base, recentAgoMs: 1000, failing: ["Gian B"] }, { asked: true });
    expect(m).toContain('Gian "Gian B" đang lỗi kết nối với sàn');
    expect(m).not.toContain("đã hỏi lại sàn");
  });

  it("tra lại sau khi worker đáp → đã hỏi lại sàn mà vẫn không có", () => {
    expect(lookupMissMessage("ABC123", { ...base, recentAgoMs: 4000 }, { asked: true })).toBe(
      'Không tìm thấy đơn nào có mã "ABC123". Hubsell đã hỏi lại sàn mà vẫn không có. Kiểm tra tem có đúng kiện của shop không.'
    );
    // Màn quét gửi recheck mà thật ra chưa hề hỏi sàn → không nhận vơ.
    expect(lookupMissMessage("ABC123", base, { asked: true })).toBe('Không tìm thấy đơn nào có mã "ABC123"');
  });

  it("gặp giới hạn 5 phút → nói rõ vừa hỏi cách đây bao lâu (giới hạn phải hiện cho người dùng)", () => {
    expect(lookupMissMessage("X", { ...base, recentAgoMs: 20_000 })).toContain("vừa hỏi sàn cách đây chưa tới một phút nên chưa hỏi lại");
    expect(lookupMissMessage("X", { ...base, recentAgoMs: 185_000 })).toContain("vừa hỏi sàn cách đây 3 phút nên chưa hỏi lại");
  });
});

describe("công tắc SCAN_RESCUE", () => {
  it("mặc định bật; chỉ 'off' mới tắt", () => {
    expect(scanRescueEnabled({})).toBe(true);
    expect(scanRescueEnabled({ SCAN_RESCUE: "" })).toBe(true);
    expect(scanRescueEnabled({ SCAN_RESCUE: "on" })).toBe(true);
    expect(scanRescueEnabled({ SCAN_RESCUE: " OFF " })).toBe(false);
  });
});

describe("hàng rào chống tái phạm", () => {
  const src = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");

  it("đường đơn hàng không gọi đồng bộ sàn trong request, không giữ mốc nghỉ trong RAM", () => {
    const orders = src("routes/orders.ts");
    expect(orders).not.toMatch(/\bsync(Shopee|Tiktok|Lazada)(Orders|Returns)\b/);
    expect(orders).not.toMatch(/lastLookupSyncAt|LOOKUP_SYNC_COOLDOWN/);
    // Mọi quyết định xin / chờ đi qua một chỗ.
    expect(orders).toContain("requestFastSync(");
    expect(orders).toContain("fastSyncState(");
  });

  it("worker đáp lượt xin ở cả ba nhánh sàn của lượt quét nhanh và ở lưới đỡ cuối lượt", () => {
    const worker = src("workers/order-auto-sync.ts");
    expect(worker.match(/await opts\.onReadsDone\?\.\(\);/g)).toHaveLength(3);
    expect(worker).toMatch(/if \(!run\.historyOnly\) await answerFastSync\(\);/);
    expect(worker).toContain("fastSyncRequestedWhere(stale, [...inFlight])");
  });
});
