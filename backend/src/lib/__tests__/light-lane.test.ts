// ============================================================
// LÀN NHẸ — luật của `onLightLane` (lib/light-lane.ts), không chạm database.
// Lời hứa phải giữ: có làn thì KHÔNG BAO GIỜ tệ hơn lúc chưa có làn.
// ============================================================
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("../prisma", () => ({ prisma: { tag: "main" } }));
vi.mock("../prisma-light", () => ({ prismaLightOrNull: null, lightLanePool: 0, lightLaneStatementTimeoutMs: 0 }));

import {
  BREAK_AFTER,
  BREAK_MS,
  BREAK_RATIO,
  BREAK_WINDOW_MS,
  LaneDeadlineError,
  createLightLane,
  formatLightWindow,
  lightFallbackReason,
  lightLaneEnabled,
  onLightLane,
  probeLightLane,
} from "../light-lane";

const main = { tag: "main" } as unknown as PrismaClient;
const light = { tag: "light" } as unknown as PrismaClient;
const tagOf = (db: PrismaClient) => (db as unknown as { tag: string }).tag;

function setup() {
  let t = 1_000_000;
  const lines: string[] = [];
  const lane = createLightLane({ main, light, now: () => t, log: (l) => lines.push(l) });
  return { lane, lines, tick: (ms: number) => (t += ms) };
}

describe("làn tắt", () => {
  it("không đặt LIGHT_DB_POOL: chạy thẳng trên bể chính, đúng một lần, không đếm gì", async () => {
    expect(lightLaneEnabled).toBe(false);
    const work = vi.fn(async (db: PrismaClient) => tagOf(db));
    expect(await onLightLane("x", work)).toBe("main");
    expect(work).toHaveBeenCalledTimes(1);
    expect(await probeLightLane()).toContain("Làn nhẹ tắt");
  });

  it("lỗi của việc khi làn tắt đi thẳng ra nơi gọi, không chạy lại", async () => {
    const lane = createLightLane({ main, light: main });
    const work = vi.fn(async () => {
      throw new Error("hỏng");
    });
    await expect(lane.run("x", work)).rejects.toThrow("hỏng");
    expect(work).toHaveBeenCalledTimes(1);
  });
});

describe("làn bật", () => {
  it("việc chạy trên làn, một lần", async () => {
    const { lane } = setup();
    const work = vi.fn(async (db: PrismaClient) => tagOf(db));
    expect(await lane.run("auth.user", work)).toBe("light");
    expect(work).toHaveBeenCalledTimes(1);
    expect(lane.snapshot()).toMatchObject({ onLane: 1, skipped: 0, broken: false });
  });

  it("làn hết chỗ (P2024): chạy lại đúng việc đó trên bể chính và trả kết quả của bể chính", async () => {
    const { lane } = setup();
    const work = vi.fn(async (db: PrismaClient) => {
      if (tagOf(db) === "light") throw Object.assign(new Error("Timed out fetching a new connection from the connection pool"), { code: "P2024" });
      return "từ bể chính";
    });
    expect(await lane.run("auth.user", work)).toBe("từ bể chính");
    expect(work.mock.calls.map(([db]) => tagOf(db))).toEqual(["light", "main"]);
    expect(lane.snapshot().fallback).toEqual({ pool: 1, timeout: 0, other: 0 });
  });

  it("câu bị database cắt vì quá hạn, hoặc lỗi lạ: cũng rơi về bể chính", async () => {
    const { lane } = setup();
    const failing = (err: unknown) => async (db: PrismaClient) => {
      if (tagOf(db) === "light") throw err;
      return "ok";
    };
    expect(await lane.run("a", failing(new Error("ERROR: canceling statement due to statement timeout")))).toBe("ok");
    expect(await lane.run("b", failing(new Error("Can't reach database server")))).toBe("ok");
    expect(lane.snapshot().fallback).toEqual({ pool: 0, timeout: 1, other: 1 });
  });

  it("bể chính cũng lỗi: nơi gọi nhận lỗi của BỂ CHÍNH (để chốt đăng nhập trả 503 như trước)", async () => {
    const { lane } = setup();
    const work = async (db: PrismaClient) => {
      throw Object.assign(new Error(tagOf(db)), { code: tagOf(db) === "light" ? "P2024" : "P2028" });
    };
    await expect(lane.run("auth.user", work)).rejects.toMatchObject({ message: "main", code: "P2028" });
  });

  const laneFails = async (db: PrismaClient) => {
    if (tagOf(db) === "light") throw Object.assign(new Error("hết chỗ"), { code: "P2024" });
    return tagOf(db);
  };
  const ok = async (db: PrismaClient) => tagOf(db);

  it(`làn hỏng hẳn: sau ${BREAK_AFTER} lượt lỗi thì nghỉ làn, các lượt sau đi thẳng bể chính (không thử làn nữa)`, async () => {
    const { lane, lines } = setup();
    for (let i = 0; i < BREAK_AFTER; i++) expect(await lane.run("auth.user", laneFails)).toBe("main");
    expect(lane.snapshot().broken).toBe(true);
    expect(lines.join("\n")).toContain("NGHỈ LÀN");

    const work = vi.fn(laneFails);
    expect(await lane.run("auth.user", work)).toBe("main");
    expect(work, "đang nghỉ làn thì không được thử làn (khỏi bắt request chờ thêm)").toHaveBeenCalledTimes(1);
    expect(lane.snapshot().skipped).toBe(1);
  });

  it("làn hỏng MỘT PHẦN (lỗi xen kẽ thành công) vẫn bị ngắt — đếm theo tỷ lệ, không theo 'lỗi liền nhau'", async () => {
    const { lane, tick } = setup();
    // Cứ 2 lượt tốt thì 1 lượt lỗi = 33 % lỗi, trên ngưỡng BREAK_RATIO.
    expect(1 / 3).toBeGreaterThanOrEqual(BREAK_RATIO);
    let broke = false;
    for (let i = 0; i < 60 && !broke; i++) {
      await lane.run("a", i % 3 === 2 ? laneFails : ok);
      tick(200);
      broke = lane.snapshot().broken;
    }
    expect(broke).toBe(true);
  });

  it("lỗi lẻ tẻ không ngắt làn: tỷ lệ thấp, hoặc các lỗi cách nhau quá cửa sổ xét", async () => {
    const { lane, tick } = setup();
    // 1 lỗi trên 20 lượt (5 %) kéo dài: không ngắt.
    for (let i = 0; i < 400; i++) {
      await lane.run("a", i % 20 === 19 ? laneFails : ok);
      tick(100);
    }
    expect(lane.snapshot().broken).toBe(false);
    // Toàn lỗi nhưng mỗi lỗi cách nhau hơn nửa cửa sổ: trong cửa sổ không bao giờ đủ BREAK_AFTER lỗi.
    const sparse = setup();
    for (let i = 0; i < BREAK_AFTER * 3; i++) {
      await sparse.lane.run("a", laneFails);
      sparse.tick(BREAK_WINDOW_MS / 2 + 1);
    }
    expect(sparse.lane.snapshot().broken).toBe(false);
  });

  it("hết hạn nghỉ: đúng MỘT lượt dò được thử làn, các lượt tới cùng lúc đi bể chính; dò tốt thì mở lại làn", async () => {
    const { lane, lines, tick } = setup();
    for (let i = 0; i < BREAK_AFTER; i++) await lane.run("auth.user", laneFails);
    tick(BREAK_MS + 1);

    let releaseProbe: (v: string) => void = () => undefined;
    const onLight: string[] = [];
    const slowProbe = (db: PrismaClient) => {
      if (tagOf(db) !== "light") return Promise.resolve("main");
      onLight.push("probe");
      return new Promise<string>((r) => (releaseProbe = r));
    };
    const probe = lane.run("auth.user", slowProbe);
    await Promise.resolve();
    await Promise.resolve();
    // Trong lúc lượt dò còn chạy, mười lượt khác tới: không lượt nào được chạm làn.
    const others = await Promise.all(Array.from({ length: 10 }, () => lane.run("auth.user", async (db) => (tagOf(db) === "light" ? (onLight.push("other"), "light") : "main"))));
    expect(others).toEqual(Array(10).fill("main"));
    expect(onLight).toEqual(["probe"]);

    releaseProbe("light");
    expect(await probe).toBe("light");
    expect(lines.join("\n")).toContain("Lượt dò xong tốt");
    expect(await lane.run("auth.user", ok)).toBe("light");
    expect(lane.snapshot().broken).toBe(false);
  });

  it("lượt dò vẫn lỗi: nghỉ làn tiếp ngay, không bắt cả loạt request trả giá thêm lần nữa", async () => {
    const { lane, tick } = setup();
    for (let i = 0; i < BREAK_AFTER; i++) await lane.run("auth.user", laneFails);
    tick(BREAK_MS + 1);
    expect(await lane.run("auth.user", laneFails)).toBe("main"); // lượt dò
    expect(lane.snapshot().broken).toBe(true);
    const work = vi.fn(laneFails);
    await lane.run("auth.user", work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("việc trên làn quá hạn phía Node (không dựa vào database cắt câu): rơi về bể chính; lỗi muộn của làn bị nuốt", async () => {
    const lines: string[] = [];
    const lane = createLightLane({ main, light, deadlineMs: 40, log: (l) => lines.push(l) });
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const t0 = Date.now();
      const out = await lane.run("auth.user", (db) =>
        tagOf(db) === "light" ? new Promise<string>((_, reject) => setTimeout(() => reject(new Error("lỗi muộn của làn")), 120)) : Promise.resolve("main")
      );
      expect(out).toBe("main");
      expect(Date.now() - t0).toBeLessThan(110);
      expect(lane.snapshot().fallback).toEqual({ pool: 0, timeout: 1, other: 0 });
      await new Promise((r) => setTimeout(r, 160));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("việc ném lỗi ĐỒNG BỘ trên làn cũng rơi về bể chính, không làm hỏng request", async () => {
    const { lane } = setup();
    const out = await lane.run("x", ((db: PrismaClient) => {
      if (tagOf(db) === "light") throw new Error("ném đồng bộ");
      return Promise.resolve("main");
    }) as (db: PrismaClient) => Promise<string>);
    expect(out).toBe("main");
  });

  it("mỗi 10 phút ghi một dòng tổng; cửa sổ không có lượt nào thì im", async () => {
    const { lane, lines, tick } = setup();
    await lane.run("a", async () => 1);
    await lane.run("auth.user", async (db) => {
      if (tagOf(db) === "light") throw Object.assign(new Error("dòng đầu\ndòng cuối của lỗi"), { code: "P2024" });
      return 2;
    });
    tick(10 * 60_000 + 1);
    await lane.run("a", async () => 3);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("2 lượt · đi làn 1");
    expect(lines[0]).toContain("RƠI VỀ BỂ CHÍNH 1 (hết chỗ 1 · quá hạn 0 · khác 0)");
    expect(lines[0]).toContain("auth.user: dòng cuối của lỗi");
    tick(10 * 60_000 + 1);
    await lane.run("a", async () => 4);
    tick(10 * 60_000 + 1);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("[Làn nhẹ] 10 phút: 1 lượt · đi làn 1 · lâu nhất 0 ms");
  });
});

describe("xếp loại lỗi và dòng log", () => {
  it("lightFallbackReason", () => {
    expect(lightFallbackReason({ code: "P2024" })).toBe("pool");
    expect(lightFallbackReason({ code: "P2028" })).toBe("pool");
    expect(lightFallbackReason(new Error("db error: ERROR: canceling statement due to statement timeout"))).toBe("timeout");
    expect(lightFallbackReason({ message: "Code: `57014`" })).toBe("timeout");
    expect(lightFallbackReason(new LaneDeadlineError(6000))).toBe("timeout");
    expect(lightFallbackReason(null)).toBe("other");
    expect(lightFallbackReason("chuỗi")).toBe("other");
  });

  it("formatLightWindow: sạch thì gọn, có rơi thì nêu rõ", () => {
    const clean = { start: 0, onLane: 40, fallback: { pool: 0, timeout: 0, other: 0 }, skipped: 0, maxMs: 12.4, lastError: "" };
    expect(formatLightWindow(clean)).toBe("[Làn nhẹ] 10 phút: 40 lượt · đi làn 40 · lâu nhất 12 ms");
    const dirty = { ...clean, fallback: { pool: 2, timeout: 1, other: 0 }, skipped: 7, lastError: "auth.user: hết chỗ" };
    expect(formatLightWindow(dirty)).toBe(
      "[Làn nhẹ] 10 phút: 50 lượt · đi làn 40 · lâu nhất 12 ms · RƠI VỀ BỂ CHÍNH 3 (hết chỗ 2 · quá hạn 1 · khác 0) · bỏ qua làn vì đang nghỉ 7 · lỗi gần nhất: auth.user: hết chỗ"
    );
  });
});
