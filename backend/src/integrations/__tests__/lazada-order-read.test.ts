// ============================================================
// ĐỌC DANH SÁCH ĐƠN LAZADA KHÔNG MẤT ĐƠN KHI GIAN LỚN — 21/12/2026
// (docs/DONG-BO-GIAI-DOAN-3.md mục 9)
//
// Bản cũ: tối đa 100 trang × 100 đơn cho cả lượt 90 ngày, chạm trần là bỏ phần cũ
// hơn, cờ nạp lịch sử vẫn hạ; và gom hết đơn vào RAM rồi mới ghi.
// Hợp đồng mới: trang nào đọc xong đưa ngay cho tầng ghi; trục ngày tạo chạm trần
// thì neo `created_before` ở đơn cũ nhất đã đọc và đọc tiếp từ offset 0 tới khi sàn
// hết đơn; không tiến được (sàn trả sai thứ tự, cả chuỗi trang cùng một giây) thì
// báo `truncated`, KHÔNG BAO GIỜ lặng lẽ coi là đủ. Trục biến động (mốc nước của
// worker) giữ nguyên hành vi cũ. Sàn giả, không DB, không gọi sàn.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOrders } from "../lazada/client";
import type { LazadaConfig } from "../lazada/config";
import { lazadaDescResumeBefore, readLazadaOrderList } from "../lazada/service";

type FakeOrder = { order_id: string; created_at: string; sec: number };

const NEWEST = 1_800_000_000;
/** Lazada trả mốc thời gian dạng chuỗi kèm múi giờ +0700. */
const lazadaTime = (sec: number) =>
  new Date((sec + 7 * 3600) * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " +0700");

/** N đơn rải đều từ `newest` lùi dần, mỗi đơn cách nhau `stepSec` giây. */
const spread = (n: number, newest: number, stepSec: number, prefix = "o"): FakeOrder[] =>
  Array.from({ length: n }, (_, i) => {
    const sec = newest - i * stepSec;
    return { order_id: `${prefix}${i}`, created_at: lazadaTime(sec), sec };
  });

/**
 * Sàn giả: lọc `created_before` (đóng — "before or on" như tài liệu; `exclusive`
 * để thử trường hợp sàn hiểu mốc mở), trả theo ngày tạo giảm dần, phân trang offset.
 */
function fakeLazada(
  orders: FakeOrder[],
  o: { pageSize?: number; sort?: "DESC" | "ASC"; exclusive?: boolean } = {}
) {
  const pageSize = o.pageSize ?? 100;
  const calls: { before: number | undefined; offset: number }[] = [];
  const fetchPage = async (before: number | undefined, offset: number) => {
    calls.push({ before, offset });
    const rows = orders
      .filter((x) => before === undefined || (o.exclusive ? x.sec < before : x.sec <= before))
      .sort((a, b) => (o.sort === "ASC" ? a.sec - b.sec : b.sec - a.sec));
    return rows.slice(offset, offset + pageSize);
  };
  return { fetchPage, calls };
}

async function readAll(shop: ReturnType<typeof fakeLazada>, maxPages: number, resumable = true, pageSize = 100) {
  const seen = new Set<string>();
  let rowsRead = 0;
  let biggestPage = 0;
  const r = await readLazadaOrderList<FakeOrder>({
    maxPages,
    pageSize,
    resumable,
    fetchPage: shop.fetchPage,
    onPage: async (page) => {
      rowsRead += page.length;
      biggestPage = Math.max(biggestPage, page.length);
      for (const x of page) seen.add(x.order_id);
    },
  });
  return { ...r, seen, rowsRead, biggestPage };
}

describe("lazadaDescResumeBefore — mốc đọc tiếp khi lượt ngày tạo chạm trần", () => {
  it("dãy giảm dần → giây của đơn cũ nhất + 1", () => {
    expect(lazadaDescResumeBefore([900, 800, 800, 650], 1000)).toBe(651);
  });
  it("chuỗi trang đầu chưa có mốc trên → vẫn trả mốc", () => {
    expect(lazadaDescResumeBefore([900, 650], undefined)).toBe(651);
  });
  it("chưa thấy ngày tạo nào → undefined", () => {
    expect(lazadaDescResumeBefore([], undefined)).toBeUndefined();
  });
  it("sàn trả không giảm dần → undefined (không biết phần nào đã trọn)", () => {
    expect(lazadaDescResumeBefore([900, 650, 700], 1000)).toBeUndefined();
  });
  it("mốc không lùi (cả chuỗi trang cùng giây với mốc cũ) → undefined, không lặp vô hạn", () => {
    expect(lazadaDescResumeBefore([999, 999, 999], 1000)).toBeUndefined();
  });
});

describe("readLazadaOrderList — trục ngày tạo (nạp lịch sử / Đồng bộ đơn tay) đọc trọn", () => {
  it("gian dưới trần → một chuỗi trang, không neo lại, không gửi created_before", async () => {
    const shop = fakeLazada(spread(250, NEWEST, 60));
    const r = await readAll(shop, 100);
    expect(r).toMatchObject({ truncated: false, resumes: 0, pages: 3 });
    expect(r.seen.size).toBe(250);
    expect(shop.calls.every((c) => c.before === undefined)).toBe(true);
  });

  it("ca lỗi cũ: 27.000 đơn trong 90 ngày, trần 100 trang × 100 → đọc đủ 27.000 (bản cũ dừng ở 10.000)", async () => {
    const shop = fakeLazada(spread(27_000, NEWEST, 288));
    const r = await readAll(shop, 100);
    expect(r.truncated).toBe(false);
    expect(r.resumes).toBe(2);
    expect(r.seen.size).toBe(27_000);
    // Mỗi lần neo lại bắt đầu từ offset 0; offset không bao giờ sâu hơn trần cũ.
    expect(Math.max(...shop.calls.map((c) => c.offset))).toBeLessThanOrEqual(9_900);
    expect(shop.calls.filter((c) => c.offset === 0)).toHaveLength(3);
  });

  it("ghi từng trang: onPage không bao giờ nhận quá một trang (không gom cả lượt vào RAM)", async () => {
    const r = await readAll(fakeLazada(spread(27_000, NEWEST, 288)), 100);
    expect(r.biggestPage).toBe(100);
  });

  it("nhiều đơn cùng một giây ngay chỗ neo → không sót đơn nào", async () => {
    // 9.995 đơn rải đều, rồi 12 đơn CÙNG giây vắt qua mép trang thứ 100, rồi 300 đơn cũ hơn.
    const head = spread(9_995, NEWEST, 100);
    const sameSec = NEWEST - 9_995 * 100;
    const mid: FakeOrder[] = Array.from({ length: 12 }, (_, i) => ({
      order_id: `s${i}`,
      created_at: lazadaTime(sameSec),
      sec: sameSec,
    }));
    const tail = spread(300, sameSec - 100, 100, "t");
    const all = [...head, ...mid, ...tail];
    for (const exclusive of [false, true]) {
      const r = await readAll(fakeLazada(all, { exclusive }), 100);
      expect(r.truncated).toBe(false);
      expect(r.seen.size).toBe(9_995 + 12 + 300); // đúng cả khi sàn hiểu created_before là mốc mở
    }
  });

  it("gian rất lớn: 120.000 đơn → neo lại nhiều lần, vẫn đủ", async () => {
    const shop = fakeLazada(spread(120_000, NEWEST, 60));
    const r = await readAll(shop, 100);
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(120_000);
    expect(r.resumes).toBeGreaterThanOrEqual(11);
  });

  it("số đơn đúng bằng bội số của trần → không báo cắt oan", async () => {
    const shop = fakeLazada(spread(400, NEWEST, 60), { pageSize: 100 });
    const r = await readAll(shop, 2);
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(400);
  });

  it("sàn trả TĂNG dần dù xin giảm dần → truncated (không lặng lẽ coi là đủ)", async () => {
    const shop = fakeLazada(spread(27_000, NEWEST, 288), { sort: "ASC" });
    const r = await readAll(shop, 100);
    expect(r.truncated).toBe(true);
    expect(r.resumes).toBe(0);
  });

  it("hơn một chuỗi trang toàn đơn cùng một giây → truncated, có dừng", async () => {
    const same: FakeOrder[] = Array.from({ length: 900 }, (_, i) => ({
      order_id: `x${i}`,
      created_at: lazadaTime(NEWEST),
      sec: NEWEST,
    }));
    const r = await readAll(fakeLazada(same), 2);
    expect(r.truncated).toBe(true);
    expect(r.pages).toBeLessThanOrEqual(4);
  });

  it("đơn không có ngày tạo đọc được → không có mốc neo → truncated", async () => {
    const bad = spread(500, NEWEST, 60).map((x) => ({ ...x, created_at: "" }));
    const r = await readAll(fakeLazada(bad), 2);
    expect(r.truncated).toBe(true);
    expect(r.seen.size).toBe(200);
  });
});

describe("readLazadaOrderList — trục biến động (mốc nước của worker) GIỮ hành vi cũ", () => {
  it("chạm trần là truncated, không neo lại, đọc đúng 100 trang", async () => {
    const shop = fakeLazada(spread(27_000, NEWEST, 288));
    const r = await readAll(shop, 100, false);
    expect(r).toMatchObject({ truncated: true, resumes: 0, pages: 100 });
    expect(r.seen.size).toBe(10_000);
    expect(shop.calls.every((c) => c.before === undefined)).toBe(true);
  });

  it("dưới trần → đọc trọn", async () => {
    const r = await readAll(fakeLazada(spread(250, NEWEST, 60)), 100, false);
    expect(r).toMatchObject({ truncated: false, pages: 3 });
  });
});

describe("getOrders — created_before nằm trên yêu cầu khi neo lại", () => {
  const cfg: LazadaConfig = { appKey: "k", appSecret: "s", redirectUri: "https://x/cb" } as LazadaConfig;
  const fetchSpy = vi.fn();
  beforeEach(() => {
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      json: async () => ({ code: "0", data: { count: 0, orders: [] } }),
      text: async () => JSON.stringify({ code: "0", data: { count: 0, orders: [] } }),
    });
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => vi.unstubAllGlobals());

  const sentParams = () => {
    const [url, init] = fetchSpy.mock.calls[0] as [string, { body?: unknown } | undefined];
    const fromUrl = new URL(String(url)).searchParams;
    const fromBody = new URLSearchParams(typeof init?.body === "string" ? init.body : String(init?.body ?? ""));
    return (name: string) => fromUrl.get(name) ?? fromBody.get(name);
  };

  it("có createdBefore → gửi created_before cùng created_after, vẫn sắp created_at DESC", async () => {
    await getOrders(
      { accessToken: "t", createdAfter: "2026-09-22T00:00:00.000Z", createdBefore: "2026-11-01T00:00:00.000Z", offset: 0, limit: 100 },
      cfg
    );
    const p = sentParams();
    expect(p("created_after")).toBe("2026-09-22T00:00:00.000Z");
    expect(p("created_before")).toBe("2026-11-01T00:00:00.000Z");
    expect(p("sort_by")).toBe("created_at");
    expect(p("sort_direction")).toBe("DESC");
  });

  it("không có createdBefore → không gửi created_before (hành vi cũ)", async () => {
    await getOrders({ accessToken: "t", createdAfter: "2026-09-22T00:00:00.000Z" }, cfg);
    expect(sentParams()("created_before")).toBeNull();
  });
});

// ============================================================
// NGÂN SÁCH TRANG — nạp lịch sử theo mốc (lát 3.10, services/history-cursor.ts)
// Một lượt đọc MỘT cửa sổ ngày tạo (có mốc trên ngay từ chuỗi đầu) với trần số
// trang; hết ngân sách thì báo "đã đọc trọn từ giây nào" để lượt sau đọc tiếp.
// ============================================================
describe("readLazadaOrderList — ngân sách trang (một cửa sổ)", () => {
  async function readBudget(shop: ReturnType<typeof fakeLazada>, before: number, pageBudget: number, maxPages = 100) {
    const seen: FakeOrder[] = [];
    const r = await readLazadaOrderList<FakeOrder>({
      maxPages,
      pageSize: 100,
      resumable: true,
      initialBefore: before,
      pageBudget,
      fetchPage: shop.fetchPage,
      onPage: async (page) => void seen.push(...page),
    });
    return { ...r, seen };
  }

  it("mốc trên của cửa sổ được gửi ngay từ trang đầu", async () => {
    const shop = fakeLazada(spread(50, NEWEST, 60));
    await readBudget(shop, NEWEST - 600, 40);
    expect(shop.calls[0]).toEqual({ before: NEWEST - 600, offset: 0 });
  });

  it("hết ngân sách giữa cửa sổ → dừng đúng số trang, báo mốc = giây của đơn cũ nhất đã đọc + 1", async () => {
    const shop = fakeLazada(spread(9000, NEWEST, 30));
    const r = await readBudget(shop, NEWEST, 40);
    expect(r).toMatchObject({ pages: 40, truncated: true });
    expect(r.seen).toHaveLength(4000);
    expect(r.coveredFromSec).toBe(Math.min(...r.seen.map((x) => x.sec)) + 1);
  });

  it("nhiều lượt nối nhau theo mốc → đủ mọi đơn, dù sàn hiểu mốc đóng hay mở", async () => {
    for (const exclusive of [false, true]) {
      const all = spread(9000, NEWEST - 1, 30);
      const shop = fakeLazada(all, { exclusive });
      const ids = new Set<string>();
      let before = NEWEST;
      let runs = 0;
      for (; runs < 20; runs++) {
        const r = await readBudget(shop, before, 40);
        expect(r.pages).toBeLessThanOrEqual(40);
        r.seen.forEach((x) => ids.add(x.order_id));
        if (!r.truncated) break;
        expect(r.coveredFromSec!).toBeLessThan(before);
        before = r.coveredFromSec!;
      }
      expect(ids.size).toBe(all.length);
      expect(runs).toBe(2); // 3 lượt: 4.000 + 4.000 + phần còn lại
    }
  });

  it("đọc hết trong ngân sách → không cắt, không báo mốc", async () => {
    const shop = fakeLazada(spread(250, NEWEST, 60));
    const r = await readBudget(shop, NEWEST, 40);
    expect(r).toMatchObject({ truncated: false, pages: 3 });
    expect(r.coveredFromSec).toBeUndefined();
  });

  it("sàn trả TĂNG dần → hết ngân sách nhưng KHÔNG báo mốc", async () => {
    const shop = fakeLazada(spread(9000, NEWEST, 30), { sort: "ASC" });
    const r = await readBudget(shop, NEWEST, 40);
    expect(r.truncated).toBe(true);
    expect(r.coveredFromSec).toBeUndefined();
  });

  it("ngân sách lớn hơn trần một chuỗi trang → neo lại trong lượt, mốc vẫn không bỏ sót đơn mới hơn", async () => {
    const all = spread(9000, NEWEST, 30);
    const shop = fakeLazada(all);
    const r = await readBudget(shop, NEWEST, 25, 10);
    expect(r).toMatchObject({ pages: 25, truncated: true, resumes: 2 });
    const seenIds = new Set(r.seen.map((x) => x.order_id));
    expect(all.filter((x) => x.sec >= r.coveredFromSec! && !seenIds.has(x.order_id))).toHaveLength(0);
  });
});
