// ============================================================
// THỨ TỰ XIN SÀN KHI TÌM ĐƠN TIKTOK — Pha A 18/10/2026 (docs/CUNG-HOA-LOP-GOI-SAN.md 3b H1)
// + 19/10/2026: đường mốc nước đọc CŨ → MỚI (docs/DONG-BO-GIAI-DOAN-3.md mục 2.8)
//
// Đo 24/24 gian: không gửi sort_field thì TikTok trả create_time TĂNG dần dù lọc
// update_time → lượt bị cắt giữ phần cũ, mốc vét lát 3.2 trỏ sai, mốc nước Siêu Thị
// 8686 kẹt. 19/10 kẹt kiểu hai: đọc MỚI → CŨ bị cắt thì phần đã đọc không được ghi
// nhận, gian > 2.500 biến động/cửa sổ đọc lại mãi. Hợp đồng: sort theo ĐÚNG trục
// lọc; đường mốc nước ASC (cũ → mới) và chỉ tin khi dãy không giảm; đường tay DESC;
// client phải đưa đúng hai tham số ấy lên query. Không DB, không gọi sàn (fetch giả).
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOrders } from "../tiktok/client";
import type { TikTokConfig } from "../tiktok/config";
import { resetTiktokRateLimitLanes } from "../tiktok/rate-limit";
import {
  readTiktokOrderSlice,
  tiktokAscCoveredUpTo,
  tiktokDescResumeBefore,
  tiktokOrderSearchSort,
} from "../tiktok/service";

const cfg: TikTokConfig = { appKey: "k", appSecret: "s", serviceId: "1", redirectUri: "https://x/cb" };
const fetchSpy = vi.fn();
const ok = (data: unknown) => ({ status: 200, headers: new Headers(), json: async () => ({ code: 0, message: "Success", data }) });

beforeEach(() => {
  resetTiktokRateLimitLanes();
  fetchSpy.mockReset();
  fetchSpy.mockResolvedValue(ok({ orders: [], total_count: 0 }));
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

const calledUrl = () => new URL(String(fetchSpy.mock.calls[0][0]));

describe("tiktokOrderSearchSort — cùng trục với bộ lọc", () => {
  it("quét theo update_time có MỐC NƯỚC (worker) → sort_field=update_time ASC (cũ → mới)", () => {
    expect(tiktokOrderSearchSort(true, true)).toEqual({ sortField: "update_time", sortOrder: "ASC" });
  });
  it("quét theo update_time đường tay (daysBack, không mốc nước) → update_time DESC như cũ", () => {
    expect(tiktokOrderSearchSort(true)).toEqual({ sortField: "update_time", sortOrder: "DESC" });
    expect(tiktokOrderSearchSort(true, false)).toEqual({ sortField: "update_time", sortOrder: "DESC" });
  });
  it("quét theo create_time (đồng bộ tay 90 ngày) → sort_field=create_time DESC, oldestFirst không tác dụng", () => {
    expect(tiktokOrderSearchSort(false)).toEqual({ sortField: "create_time", sortOrder: "DESC" });
    expect(tiktokOrderSearchSort(false, true)).toEqual({ sortField: "create_time", sortOrder: "DESC" });
  });
});

describe("tiktokAscCoveredUpTo — lượt cũ → mới bị cắt ghi nhận phần đã đọc", () => {
  it("bị cắt, dãy không giảm (cho phép bằng nhau) → mốc = update_time cuối", () => {
    expect(tiktokAscCoveredUpTo([100, 100, 150, 200], true)).toBe(200);
  });
  it("không bị cắt → undefined (mốc nước tự tiến tới now0, không cần mốc này)", () => {
    expect(tiktokAscCoveredUpTo([100, 150], false)).toBeUndefined();
  });
  it("sàn trả sai thứ tự → undefined: không bao giờ tiến mốc sai", () => {
    expect(tiktokAscCoveredUpTo([100, 200, 150], true)).toBeUndefined();
  });
  it("không có dòng → undefined", () => {
    expect(tiktokAscCoveredUpTo([], true)).toBeUndefined();
  });
});

describe("fetchOrders — sort_field / sort_order nằm trên query", () => {
  it("truyền sortField/sortOrder → có mặt trên URL, bộ lọc thời gian vẫn ở body", async () => {
    await fetchOrders(
      { accessToken: "t", shopCipher: "c", updateTimeGe: 100, updateTimeLt: 200, pageSize: 100, ...tiktokOrderSearchSort(true, true) },
      cfg
    );
    const url = calledUrl();
    expect(url.pathname).toBe("/order/202309/orders/search");
    expect(url.searchParams.get("sort_field")).toBe("update_time");
    expect(url.searchParams.get("sort_order")).toBe("ASC");
    expect(url.searchParams.get("page_size")).toBe("100");
    const init = fetchSpy.mock.calls[0][1] as { body?: string };
    expect(JSON.parse(init.body ?? "{}")).toEqual({ update_time_ge: 100, update_time_lt: 200 });
  });

  it("không truyền → không gửi sort_* (hành vi cũ cho nơi khác còn dùng)", async () => {
    await fetchOrders({ accessToken: "t", shopCipher: "c", createTimeGe: 1, createTimeLt: 2 }, cfg);
    const url = calledUrl();
    expect(url.searchParams.has("sort_field")).toBe(false);
    expect(url.searchParams.has("sort_order")).toBe(false);
  });
});

// ============================================================
// LÁT create_time VƯỢT TRẦN TRANG — 21/12/2026
// Gian khách mới nối, hơn 2.500 đơn trong một lát 15 ngày: bản cũ dừng ở trần 50
// trang × 50 rồi sang lát kế → phần CŨ của lát mất hẳn (hổng 6 → 13/12), cờ nạp
// lịch sử vẫn hạ. Hợp đồng mới: trục create_time chạm trần thì neo lại ở đơn cũ
// nhất đã đọc và đọc tiếp tới khi sàn hết trang; không tiến được thì báo
// `truncated`, KHÔNG BAO GIỜ lặng lẽ coi là đủ. Sàn giả, không DB.
// ============================================================
type FakeOrder = { id: string; create_time: number };

/** Sàn giả: lọc [from, to), trả theo create_time giảm dần (hoặc tăng dần), phân trang bằng token. */
function fakeShop(orders: FakeOrder[], pageSize: number, sort: "DESC" | "ASC" = "DESC") {
  const calls: { from: number; to: number; token: string | undefined }[] = [];
  const fetchPage = async (win: { from: number; to: number }, token: string | undefined) => {
    calls.push({ ...win, token });
    const rows = orders
      .filter((o) => o.create_time >= win.from && o.create_time < win.to)
      .sort((a, b) => (sort === "DESC" ? b.create_time - a.create_time : a.create_time - b.create_time));
    const start = token ? Number(token) : 0;
    const end = start + pageSize;
    return { orders: rows.slice(start, end), next_page_token: end < rows.length ? String(end) : "" };
  };
  return { fetchPage, calls };
}

/** N đơn rải đều từ `newest` lùi dần, mỗi đơn cách nhau `stepSec` giây. */
const spread = (n: number, newest: number, stepSec: number): FakeOrder[] =>
  Array.from({ length: n }, (_, i) => ({ id: `o${i}`, create_time: newest - i * stepSec }));

async function readAll(shop: ReturnType<typeof fakeShop>, from: number, to: number, maxPages: number, resumable = true) {
  const seen = new Set<string>();
  let rowsRead = 0;
  const r = await readTiktokOrderSlice<FakeOrder>({
    from,
    to,
    maxPages,
    resumable,
    fetchPage: shop.fetchPage,
    onPage: async (page) => {
      rowsRead += page.length;
      for (const o of page) seen.add(o.id);
    },
  });
  return { ...r, seen, rowsRead };
}

describe("tiktokDescResumeBefore — mốc đọc tiếp khi lát create_time chạm trần", () => {
  it("dãy giảm dần → giây của đơn cũ nhất + 1 (mốc mở, đọc lại đơn cùng giây)", () => {
    expect(tiktokDescResumeBefore([900, 800, 800, 650], 1000)).toBe(651);
  });
  it("chưa thấy create_time nào → undefined", () => {
    expect(tiktokDescResumeBefore([], 1000)).toBeUndefined();
  });
  it("sàn trả không giảm dần → undefined (không biết phần nào đã trọn)", () => {
    expect(tiktokDescResumeBefore([900, 650, 700], 1000)).toBeUndefined();
  });
  it("mốc không lùi (cả chuỗi trang cùng giây với mốc cũ) → undefined, không lặp vô hạn", () => {
    expect(tiktokDescResumeBefore([999, 999, 999], 1000)).toBeUndefined();
  });
});

describe("readTiktokOrderSlice — đọc trọn một lát", () => {
  const FROM = 1_000_000;
  const TO = FROM + 15 * 86_400;

  it("lát dưới trần → một chuỗi trang, không neo lại", async () => {
    const shop = fakeShop(spread(120, TO - 1, 60), 50);
    const r = await readAll(shop, FROM, TO, 50);
    expect(r).toMatchObject({ truncated: false, resumes: 0, pages: 3 });
    expect(r.seen.size).toBe(120);
  });

  it("ca gian khách: 3.300 đơn trong một lát, trần 50 trang × 50 → đọc đủ 3.300, không báo cắt", async () => {
    const shop = fakeShop(spread(3300, TO - 1, 300), 50);
    const r = await readAll(shop, FROM, TO, 50);
    expect(r.truncated).toBe(false);
    expect(r.resumes).toBe(1);
    expect(r.seen.size).toBe(3300); // bản cũ dừng ở 2.500
    // Chuỗi trang nào cũng không quá trần; lần neo lại mở cửa sổ mới, không mang token cũ.
    const chains = shop.calls.filter((c) => c.token === undefined);
    expect(chains).toHaveLength(2);
    expect(chains[1].from).toBe(FROM);
    expect(chains[1].to).toBeLessThan(TO);
  });

  it("nhiều đơn cùng một giây ngay chỗ neo → không sót đơn nào (đọc lại đơn cùng giây)", async () => {
    // 2.498 đơn rải đều, rồi 10 đơn CÙNG giây vắt qua mép trang thứ 50, rồi 200 đơn cũ hơn.
    const head = spread(2498, TO - 1, 100);
    const sameSec = TO - 1 - 2498 * 100;
    const mid: FakeOrder[] = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, create_time: sameSec }));
    const tail = spread(200, sameSec - 100, 100).map((o) => ({ ...o, id: `t${o.id}` }));
    const shop = fakeShop([...head, ...mid, ...tail], 50);
    const r = await readAll(shop, FROM, TO, 50);
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(2498 + 10 + 200);
    expect(r.rowsRead).toBeGreaterThan(r.seen.size); // có đọc lại đơn cùng giây
  });

  it("gian rất lớn: 12.000 đơn trong lát → neo lại nhiều lần, vẫn đủ", async () => {
    const shop = fakeShop(spread(12_000, TO - 1, 100), 50);
    const r = await readAll(shop, FROM, TO, 50);
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(12_000);
    expect(r.resumes).toBeGreaterThanOrEqual(4);
  });

  it("trục update_time (mốc nước) giữ hành vi cũ: chạm trần là truncated, không neo lại", async () => {
    const shop = fakeShop(spread(3300, TO - 1, 300), 50);
    const r = await readAll(shop, FROM, TO, 50, false);
    expect(r).toMatchObject({ truncated: true, resumes: 0, pages: 50 });
    expect(r.seen.size).toBe(2500);
  });

  it("sàn trả TĂNG dần dù xin giảm dần → truncated (không lặng lẽ coi là đủ)", async () => {
    const shop = fakeShop(spread(3300, TO - 1, 300), 50, "ASC");
    const r = await readAll(shop, FROM, TO, 50);
    expect(r.truncated).toBe(true);
    expect(r.resumes).toBe(0);
  });

  it("hơn một chuỗi trang toàn đơn cùng một giây → truncated, có dừng", async () => {
    const same: FakeOrder[] = Array.from({ length: 300 }, (_, i) => ({ id: `x${i}`, create_time: TO - 10 }));
    const shop = fakeShop(same, 50);
    const r = await readAll(shop, FROM, TO, 2);
    expect(r.truncated).toBe(true);
    expect(r.pages).toBeLessThanOrEqual(4);
  });
});

// ============================================================
// NGÂN SÁCH TRANG — nạp lịch sử theo mốc (lát 3.10, services/history-cursor.ts)
// Một lượt chỉ đọc tối đa N trang rồi dừng và báo "đã đọc trọn từ giây nào" để
// lượt sau đọc tiếp phần cũ hơn. Không xác nhận được thì KHÔNG báo gì (mốc đứng yên).
// ============================================================
describe("readTiktokOrderSlice — ngân sách trang", () => {
  const FROM = 1_000_000;
  const TO = FROM + 15 * 86_400;

  async function readBudget(shop: ReturnType<typeof fakeShop>, to: number, pageBudget: number, maxPages = 50) {
    const seen: FakeOrder[] = [];
    const r = await readTiktokOrderSlice<FakeOrder>({
      from: FROM,
      to,
      maxPages,
      resumable: true,
      pageBudget,
      fetchPage: shop.fetchPage,
      onPage: async (page) => void seen.push(...page),
    });
    return { ...r, seen };
  }

  it("hết ngân sách giữa cửa sổ → dừng đúng số trang, báo mốc = giây của đơn cũ nhất đã đọc + 1", async () => {
    const shop = fakeShop(spread(3300, TO - 1, 300), 50);
    const r = await readBudget(shop, TO, 40);
    expect(r.pages).toBe(40);
    expect(r.truncated).toBe(true);
    expect(r.seen).toHaveLength(2000);
    expect(r.coveredFromSec).toBe(Math.min(...r.seen.map((o) => o.create_time)) + 1);
  });

  it("nhiều lượt nối nhau theo mốc → đủ mọi đơn, lượt nào cũng không quá ngân sách", async () => {
    const all = spread(7300, TO - 1, 150);
    const shop = fakeShop(all, 50);
    const ids = new Set<string>();
    let to = TO;
    let runs = 0;
    for (; runs < 20; runs++) {
      const r = await readBudget(shop, to, 40);
      expect(r.pages).toBeLessThanOrEqual(40);
      for (const o of r.seen) ids.add(o.id);
      if (!r.truncated) break;
      expect(r.coveredFromSec).toBeDefined();
      expect(r.coveredFromSec!).toBeLessThan(to); // mốc luôn lùi
      to = r.coveredFromSec!;
    }
    expect(ids.size).toBe(7300);
    expect(runs).toBe(3); // 4 lượt: 2.000 × 3 + phần còn lại
  });

  it("đọc hết cửa sổ trong ngân sách → không cắt, không báo mốc", async () => {
    const shop = fakeShop(spread(100, TO - 1, 60), 50);
    const r = await readBudget(shop, TO, 40);
    expect(r).toMatchObject({ truncated: false, pages: 2 });
    expect(r.coveredFromSec).toBeUndefined();
  });

  it("trang cuối của ngân sách cũng là trang cuối của sàn → coi là đọc hết", async () => {
    const shop = fakeShop(spread(2000, TO - 1, 60), 50);
    const r = await readBudget(shop, TO, 40);
    expect(r).toMatchObject({ truncated: false, pages: 40 });
  });

  it("sàn trả TĂNG dần → hết ngân sách nhưng KHÔNG báo mốc (không biết phần nào đã trọn)", async () => {
    const shop = fakeShop(spread(3300, TO - 1, 300), 50, "ASC");
    const r = await readBudget(shop, TO, 40);
    expect(r.truncated).toBe(true);
    expect(r.coveredFromSec).toBeUndefined();
  });

  it("ngân sách lớn hơn trần một chuỗi trang → neo lại trong lượt rồi mới dừng, mốc vẫn đúng", async () => {
    const shop = fakeShop(spread(3300, TO - 1, 300), 50);
    const r = await readBudget(shop, TO, 25, 10);
    expect(r.pages).toBe(25);
    expect(r.resumes).toBe(2);
    expect(r.truncated).toBe(true);
    const oldest = Math.min(...r.seen.map((o) => o.create_time));
    expect(r.coveredFromSec).toBe(oldest + 1);
    // Không sót đơn nào mới hơn mốc: mọi đơn ≥ mốc đều đã thấy.
    const seenIds = new Set(r.seen.map((o) => o.id));
    const all = spread(3300, TO - 1, 300);
    expect(all.filter((o) => o.create_time >= r.coveredFromSec! && !seenIds.has(o.id))).toHaveLength(0);
  });
});
