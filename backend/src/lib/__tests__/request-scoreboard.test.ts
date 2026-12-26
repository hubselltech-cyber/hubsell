// Bộ đếm của bảng điểm tốc độ (lát 0, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md) — phần thuần, không chạm database.
import { describe, expect, it } from "vitest";

import {
  SCORE_FIELDS,
  SLOW_REQUEST_MS,
  createScoreboard,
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
