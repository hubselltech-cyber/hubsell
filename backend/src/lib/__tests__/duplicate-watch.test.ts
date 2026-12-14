// Đếm lượt gọi trùng đang chạy (lib/duplicate-watch.ts, 14/12/2026) — dụng cụ đo, không đổi hành vi.
import { describe, expect, it } from "vitest";
import { callSourceOf, createDuplicateWatch, formatDuplicateWindow, groupPath } from "../duplicate-watch";

const T0 = 1_800_000_000_000;
const WINDOW = 10 * 60_000;
const app = (token = "t1", extra: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...extra });
const get = (url: string, headers: Record<string, string>) => ({ method: "GET", url, headers });

function make() {
  const lines: string[] = [];
  let now = T0;
  const watch = createDuplicateWatch({ windowMs: WINDOW, log: (l) => lines.push(l), now: () => now });
  return {
    watch,
    lines,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

describe("callSourceOf", () => {
  it("không có Bearer → khác (webhook, /health)", () => {
    expect(callSourceOf(undefined)).toBe("other");
    expect(callSourceOf({})).toBe("other");
    expect(callSourceOf({ authorization: "Basic abc" })).toBe("other");
    expect(callSourceOf({ origin: "https://app.hubsell.tech" })).toBe("other");
  });
  it("có Origin → web; có X-Hubsell-App → app mới; còn lại → app cũ", () => {
    expect(callSourceOf(app("t", { origin: "https://app.hubsell.tech" }))).toBe("web");
    expect(callSourceOf(app("t", { "x-hubsell-app": "1.6.1" }))).toBe("appNew");
    expect(callSourceOf(app("t"))).toBe("appOld");
    // app chạy giả lập web gửi cả hai → tính là web (có Origin)
    expect(callSourceOf(app("t", { origin: "http://localhost:8081", "x-hubsell-app": "1.6.1" }))).toBe("web");
  });
});

describe("groupPath", () => {
  it("bỏ tham số, thay mã bản ghi bằng :id", () => {
    expect(groupPath("/api/finance/analytics?from=2026-12-01&to=2026-12-14")).toBe("/api/finance/analytics");
    expect(groupPath("/api/orders/cmw3ush2abcdefghijklmnop12/items?x=1")).toBe("/api/orders/:id/items");
    expect(groupPath("/api/orders/587297146462897221")).toBe("/api/orders/:id");
    expect(groupPath("/api/channels")).toBe("/api/channels");
    expect(groupPath("/api/quang-cao/shopee")).toBe("/api/quang-cao/shopee");
  });
});

describe("createDuplicateWatch", () => {
  it("lượt thứ hai cùng người + cùng URL khi lượt đầu chưa xong = trùng; xong rồi gọi lại thì không", () => {
    const { watch, lines, tick } = make();
    const url = "/api/finance/analytics?from=a&to=b";
    const leave1 = watch.enter(get(url, app()));
    const leave2 = watch.enter(get(url, app()));
    const leave3 = watch.enter(get(url, app()));
    leave1();
    leave2();
    leave3();
    expect(watch.size()).toBe(0);
    watch.enter(get(url, app()))(); // sau khi mọi lượt đã xong → không trùng
    tick(WINDOW);
    watch.enter(get("/api/channels", app()))(); // request đầu của cửa sổ mới → in dòng cửa sổ cũ
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(
      "[Đo trùng] 10 phút: 4 request — web 0 (trùng 0), app mới 0 (trùng 0), app cũ 4 (trùng 2), khác 0" +
        "; trùng nhiều nhất: /api/finance/analytics 2"
    );
  });

  it("khác tham số / khác người / khác phương thức → không trùng", () => {
    const { watch, lines, tick } = make();
    const leaves = [
      watch.enter(get("/api/finance/analytics?from=a", app("t1"))),
      watch.enter(get("/api/finance/analytics?from=b", app("t1"))),
      watch.enter(get("/api/finance/analytics?from=a", app("t2"))),
      watch.enter({ method: "POST", url: "/api/finance/cash-flow/refresh", headers: app("t1") }),
      watch.enter({ method: "POST", url: "/api/finance/cash-flow/refresh", headers: app("t1") }),
    ];
    leaves.forEach((l) => l());
    tick(WINDOW);
    watch.enter(get("/health", {}))();
    expect(lines[0]).toBe("[Đo trùng] 10 phút: 5 request — web 0 (trùng 0), app mới 0 (trùng 0), app cũ 5 (trùng 0), khác 0");
  });

  it("tách nguồn: web · app mới · app cũ · khác (webhook không Bearer không bao giờ tính trùng)", () => {
    const { watch, lines, tick } = make();
    const url = "/api/analytics?x=1";
    const leaves = [
      watch.enter(get(url, app("w", { origin: "https://app.hubsell.tech" }))),
      watch.enter(get(url, app("w", { origin: "https://app.hubsell.tech" }))),
      watch.enter(get(url, app("n", { "x-hubsell-app": "1.6.1" }))),
      watch.enter(get(url, app("o"))),
      watch.enter(get(url, app("o"))),
      watch.enter(get(url, app("o"))),
      watch.enter({ method: "POST", url: "/api/webhook/tiktok", headers: {} }),
      watch.enter(get("/health", undefined as unknown as Record<string, string>)),
      watch.enter(get("/health", undefined as unknown as Record<string, string>)),
    ];
    leaves.forEach((l) => l());
    tick(WINDOW + 1);
    watch.enter(get("/health", {}))();
    expect(lines[0]).toBe(
      "[Đo trùng] 10 phút: 9 request — web 2 (trùng 1), app mới 1 (trùng 0), app cũ 3 (trùng 2), khác 3" +
        "; trùng nhiều nhất: /api/analytics 3"
    );
  });

  it("hàm rời gọi hai lần không trừ lố; không rò khóa", () => {
    const { watch } = make();
    const url = "/api/orders?page=1";
    const a = watch.enter(get(url, app()));
    const b = watch.enter(get(url, app()));
    a();
    a();
    expect(watch.size()).toBe(1);
    b();
    expect(watch.size()).toBe(0);
  });

  it("cửa sổ không có request nào → không in dòng; token không lọt vào log", () => {
    const { watch, lines, tick } = make();
    tick(WINDOW * 3);
    const leave = watch.enter(get("/api/orders?page=1", app("BI-MAT-123")));
    watch.enter(get("/api/orders?page=1", app("BI-MAT-123")))();
    leave();
    expect(lines).toHaveLength(0);
    tick(WINDOW);
    watch.enter(get("/health", {}))();
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("BI-MAT-123");
    expect(lines[0]).not.toContain("page=1");
  });

  it("xếp ba đường dẫn trùng nhiều nhất, số có chấm nghìn", () => {
    const w = {
      total: { web: 1200, appNew: 0, appOld: 3400, other: 15 },
      dup: { web: 3, appNew: 0, appOld: 1250, other: 0 },
      dupPaths: new Map([
        ["/api/orders", 90],
        ["/api/finance/analytics", 700],
        ["/api/analytics", 400],
        ["/api/expenses", 60],
      ]),
    };
    expect(formatDuplicateWindow(w, 10)).toBe(
      "[Đo trùng] 10 phút: 4.615 request — web 1.200 (trùng 3), app mới 0 (trùng 0), app cũ 3.400 (trùng 1.250), khác 15" +
        "; trùng nhiều nhất: /api/finance/analytics 700 · /api/analytics 400 · /api/orders 90"
    );
    expect(
      formatDuplicateWindow({ ...w, total: { web: 0, appNew: 0, appOld: 0, other: 0 } }, 10)
    ).toBeNull();
  });
});
