// Bộ đếm của bảng điểm tốc độ (lát 0, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md) — phần thuần, không chạm database.
import { describe, expect, it } from "vitest";

import {
  GROUP_FIELDS,
  SCORE_FIELDS,
  SLOW_REQUEST_MS,
  createGroupScoreboard,
  createScoreboard,
  groupScoreboard,
  hourStartMs,
  isPoolTimeout,
  noteRequestDone,
  notePoolTimeout,
  noteWebhookRejected,
  scoreboard,
} from "../request-scoreboard";

const H = 3_600_000;
const T0 = Date.UTC(2001, 0, 1, 10, 0, 0);

describe("bộ đếm theo giờ", () => {
  it("cộng đúng giờ: 10:59:59 và 11:00:00 rơi vào hai giờ khác nhau", () => {
    const b = createScoreboard();
    b.bump("requests", T0 + H - 1);
    b.bump("requests", T0 + H);
    b.bump("requests", T0 + H + 5, 3);
    const out = b.drain();
    expect([...out.keys()]).toEqual([hourStartMs(T0), hourStartMs(T0 + H)]);
    expect(out.get(T0)!.requests).toBe(1);
    expect(out.get(T0 + H)!.requests).toBe(4);
  });

  it("rút ra là về 0; ghi hỏng trả lại thì không mất và không đếm đôi", () => {
    const b = createScoreboard();
    b.bump("slowRequests", T0, 2);
    const taken = b.drain();
    expect(b.drain().size).toBe(0);
    // Trong lúc đang ghi có thêm số mới cùng giờ và một giờ khác.
    b.bump("slowRequests", T0, 1);
    b.bump("poolTimeouts", T0 + H, 4);
    b.restore(taken);
    const again = b.drain();
    expect(again.get(T0)).toMatchObject({ requests: 0, slowRequests: 3, poolTimeouts: 0, webhookRejected: 0 });
    expect(again.get(T0 + H)!.poolTimeouts).toBe(4);
  });
});

describe("danh sách cột", () => {
  it("mỗi số đếm có đúng một cột, dòng mới bắt đầu từ 0 ở mọi cột", () => {
    expect(new Set(SCORE_FIELDS).size).toBe(SCORE_FIELDS.length);
    const b = createScoreboard();
    b.bump("gateWaitMs", T0, 1234);
    const row = b.drain().get(T0)!;
    expect(Object.keys(row).sort()).toEqual([...SCORE_FIELDS].sort());
    expect(row.gateWaitMs).toBe(1234);
    expect(SCORE_FIELDS.filter((f) => f !== "gateWaitMs").every((f) => row[f] === 0)).toBe(true);
  });
});

describe("điểm móc", () => {
  it("request chậm tính từ đúng 5 giây", () => {
    scoreboard.drain();
    noteRequestDone(SLOW_REQUEST_MS - 1, T0);
    noteRequestDone(SLOW_REQUEST_MS, T0);
    noteRequestDone(72_800, T0);
    expect(scoreboard.drain().get(T0)).toMatchObject({ requests: 3, slowRequests: 2, poolTimeouts: 0, webhookRejected: 0 });
  });

  it("chỉ P2028 và P2024 là lỗi hết kết nối", () => {
    expect(isPoolTimeout({ code: "P2028" })).toBe(true);
    expect(isPoolTimeout({ code: "P2024" })).toBe(true);
    for (const other of [{ code: "P2002" }, new Error("x"), null, undefined, "P2028", {}]) {
      expect(isPoolTimeout(other)).toBe(false);
    }
    scoreboard.drain();
    expect(notePoolTimeout({ code: "P2002" }, T0)).toBe(false);
    expect(notePoolTimeout({ code: "P2028" }, T0)).toBe(true);
    expect(scoreboard.drain().get(T0)!.poolTimeouts).toBe(1);
  });

  it("webhook bị trả 500: luôn đếm, chỉ cộng lỗi hết kết nối khi đúng là nó", () => {
    scoreboard.drain();
    noteWebhookRejected({ code: "P2028" }, T0);
    noteWebhookRejected(new Error("database mất mạng"), T0);
    expect(scoreboard.drain().get(T0)).toMatchObject({ requests: 0, slowRequests: 0, poolTimeouts: 1, webhookRejected: 2 });
  });
});

// ───────── Theo nhóm lưu lượng (lát S1, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) ─────────

describe("bộ đếm theo nhóm lưu lượng", () => {
  it("tách theo giờ VÀ theo nhóm; rút ra là về 0", () => {
    const b = createGroupScoreboard();
    b.bump("packing", "requests", T0, 5);
    b.bump("hubsell", "requests", T0, 2);
    b.bump("packing", "requests", T0 + H, 1);
    b.bump("packing", "durationMs", T0, 1234);
    const out = b.drain().sort((x, y) => x.hour - y.hour || x.group.localeCompare(y.group));
    expect(out.map((r) => [r.hour, r.group, r.counts.requests, r.counts.durationMs])).toEqual([
      [T0, "hubsell", 2, 0],
      [T0, "packing", 5, 1234],
      [T0 + H, "packing", 1, 0],
    ]);
    expect(b.drain()).toEqual([]);
  });

  it("ghi hỏng → trả lại: cộng vào phần mới đếm, không mất, không đếm đôi", () => {
    const b = createGroupScoreboard();
    b.bump("packing", "busy", T0, 3);
    const taken = b.drain();
    b.bump("packing", "busy", T0, 1);
    b.bump("core", "requests", T0, 7);
    b.restore(taken);
    const out = b.drain();
    expect(out.find((r) => r.group === "packing")!.counts.busy).toBe(4);
    expect(out.find((r) => r.group === "core")!.counts.requests).toBe(7);
    expect(out).toHaveLength(2);
  });

  it("mọi cột khởi đầu bằng 0", () => {
    const b = createGroupScoreboard();
    b.bump("hq", "requests", T0);
    const [row] = b.drain();
    for (const f of GROUP_FIELDS) expect(row.counts[f]).toBe(f === "requests" ? 1 : 0);
  });
});

describe("noteRequestDone gắn nhãn theo đường dẫn", () => {
  it("đếm vào đúng nhóm; 503 / 429 là bận, 5xx khác là lỗi, chậm tính từ 5 giây", () => {
    scoreboard.drain();
    groupScoreboard.drain();
    noteRequestDone(120, T0, "/api/pack-videos/match", 200);
    noteRequestDone(SLOW_REQUEST_MS, T0, "/api/pack-videos", 503);
    noteRequestDone(40, T0, "/api/pack-videos/v2", 429);
    noteRequestDone(10, T0, "/api/orders", 500);
    noteRequestDone(10, T0, "/api/auth/me", 401);
    const by = Object.fromEntries(groupScoreboard.drain().map((r) => [r.group, r.counts]));
    expect(by.packing).toEqual({ requests: 3, slowRequests: 1, errors: 0, busy: 2, poolTimeouts: 0, durationMs: 120 + SLOW_REQUEST_MS + 40 });
    expect(by.hubsell).toMatchObject({ requests: 1, errors: 1, busy: 0 });
    expect(by.core).toMatchObject({ requests: 1, errors: 0, busy: 0 });
    // Bộ đếm tổng vẫn đếm đủ như trước.
    expect(scoreboard.drain().get(hourStartMs(T0))).toMatchObject({ requests: 5, slowRequests: 1 });
  });

  it("không truyền đường dẫn (cách gọi cũ) thì chỉ bộ đếm tổng chạy", () => {
    scoreboard.drain();
    groupScoreboard.drain();
    noteRequestDone(10, T0);
    expect(groupScoreboard.drain()).toEqual([]);
    expect(scoreboard.drain().get(hourStartMs(T0))!.requests).toBe(1);
  });

  it("lỗi hết kết nối đếm vào nhóm của đường dẫn; webhook bị trả lại đếm vào nhóm webhook", () => {
    scoreboard.drain();
    groupScoreboard.drain();
    expect(notePoolTimeout({ code: "P2024" }, T0, "/api/pack-videos/hours")).toBe(true);
    expect(notePoolTimeout({ code: "P2002" }, T0, "/api/pack-videos/hours")).toBe(false);
    noteWebhookRejected({ code: "P2028" }, T0);
    const by = Object.fromEntries(groupScoreboard.drain().map((r) => [r.group, r.counts.poolTimeouts]));
    expect(by).toEqual({ packing: 1, webhook: 1 });
    expect(scoreboard.drain().get(hourStartMs(T0))).toMatchObject({ poolTimeouts: 2, webhookRejected: 1 });
  });
});

