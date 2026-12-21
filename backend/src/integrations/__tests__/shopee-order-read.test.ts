// ============================================================
// ĐỌC DANH SÁCH ĐƠN SHOPEE KHÔNG MẤT ĐƠN KHI GIAN LỚN — 21/12/2026
// (docs/DONG-BO-GIAI-DOAN-3.md mục 9)
//
// Bản cũ: MỘT trần 100 trang × 100 đơn cho CẢ lượt 90 ngày, cửa sổ 15 ngày đi lùi
// từ hôm nay. Gian trên khoảng 111 đơn / ngày chạm trần giữa chừng → các cửa sổ cũ
// hơn không được đụng tới, cờ nạp lịch sử vẫn hạ. Gốc sai: lấy trần KHỐI LƯỢNG làm
// chốt chặn VÒNG LẶP.
// Hợp đồng mới (trục create_time): đi theo con trỏ tới khi sàn báo hết trang, cửa
// sổ nào cũng đọc, không dựa vào thứ tự sàn trả; chỉ dừng khi KHÔNG TIẾN (không có
// con trỏ, con trỏ lặp, nhiều trang liền không có đơn mới) và khi ấy báo
// `truncated`, KHÔNG BAO GIỜ lặng lẽ coi là đủ. Trục update_time (mốc nước của
// worker) giữ nguyên hành vi cũ. Sàn giả, không DB, không gọi sàn.
// ============================================================
import { describe, expect, it } from "vitest";
import { readShopeeOrderRange, type ShopeeOrderListPage, type ShopeeReadStop } from "../shopee/service";

const DAY = 86_400;
const END = 1_800_000_000;
const START_90 = END - 90 * DAY;
type FakeOrder = { sn: string; t: number };

/** N đơn / ngày rải đều trong `days` ngày gần nhất tính từ END lùi về. */
function shopOf(perDay: number, days: number): FakeOrder[] {
  const step = Math.floor(DAY / perDay);
  return Array.from({ length: perDay * days }, (_, i) => ({ sn: `SN${i}`, t: END - 1 - i * step }));
}

type Glitch =
  /** Trang nào cũng báo còn trang với cùng một con trỏ. */
  | "con-tro-lap"
  /** Con trỏ đổi liên tục nhưng trang nào cũng trả lại trang đầu. */
  | "noi-dung-lap"
  /** Báo còn trang mà không đưa con trỏ. */
  | "mat-con-tro";

/**
 * Sàn giả: lọc [from, to] (hai đầu đóng), phân trang bằng con trỏ kiểu vị trí.
 * `order`: thứ tự sàn trả — bộ đọc không được phụ thuộc vào nó.
 * `glitchIn`: chỉ làm hỏng cửa sổ có mốc trên = giá trị này (mặc định: mọi cửa sổ).
 */
function fakeShopee(
  orders: FakeOrder[],
  o: { pageSize?: number; order?: "moi-truoc" | "cu-truoc" | "lon-xon"; glitch?: Glitch; glitchIn?: number } = {}
) {
  const pageSize = o.pageSize ?? 100;
  const calls: { from: number; to: number; cursor: string | undefined }[] = [];
  let tick = 0;
  const fetchPage = async (win: { from: number; to: number }, cursor: string | undefined): Promise<ShopeeOrderListPage> => {
    calls.push({ ...win, cursor });
    const rows = orders.filter((x) => x.t >= win.from && x.t <= win.to);
    if (o.order === "cu-truoc") rows.sort((a, b) => a.t - b.t);
    else if (o.order === "lon-xon") rows.sort((a, b) => (a.sn < b.sn ? -1 : 1));
    else rows.sort((a, b) => b.t - a.t);
    const broken = o.glitch && (o.glitchIn === undefined || o.glitchIn === win.to);
    if (broken && o.glitch === "con-tro-lap") {
      return { sns: rows.slice(0, pageSize).map((x) => x.sn), more: true, nextCursor: "100" };
    }
    if (broken && o.glitch === "noi-dung-lap") {
      return { sns: rows.slice(0, pageSize).map((x) => x.sn), more: true, nextCursor: `c${++tick}` };
    }
    const start = cursor ? Number(cursor) : 0;
    const end = start + pageSize;
    const more = end < rows.length;
    if (broken && o.glitch === "mat-con-tro" && more) {
      return { sns: rows.slice(start, end).map((x) => x.sn), more: true, nextCursor: "" };
    }
    return { sns: rows.slice(start, end).map((x) => x.sn), more, nextCursor: more ? String(end) : "" };
  };
  return { fetchPage, calls };
}

async function read(
  shop: ReturnType<typeof fakeShopee>,
  p: { readToEnd: boolean; maxPages?: number; startFrom?: number }
) {
  const seen = new Set<string>();
  let handed = 0;
  const stops: { to: number; why: ShopeeReadStop }[] = [];
  const r = await readShopeeOrderRange({
    startFrom: p.startFrom ?? START_90,
    endSec: END,
    maxPages: p.maxPages ?? 100,
    readToEnd: p.readToEnd,
    fetchPage: shop.fetchPage,
    onPage: async (sns) => {
      handed += sns.length;
      for (const sn of sns) seen.add(sn);
    },
    onStop: (win, why) => stops.push({ to: win.to, why }),
  });
  return { ...r, seen, handed, stops };
}

describe("readShopeeOrderRange — trục create_time (nạp lịch sử / Đồng bộ đơn tay) đọc trọn", () => {
  it("gian nhỏ 30 đơn / ngày × 90 ngày → đủ 2.700 đơn, 6 cửa sổ, không báo cắt", async () => {
    const shop = fakeShopee(shopOf(30, 90));
    const r = await read(shop, { readToEnd: true });
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(2700);
    expect(new Set(shop.calls.map((c) => c.to)).size).toBe(6);
    expect(r.pages).toBe(30); // 6 cửa sổ × 450 đơn = 5 trang mỗi cửa sổ
  });

  it("ca lỗi cũ: 300 đơn / ngày × 90 ngày = 27.000 đơn → đọc đủ 27.000 (bản cũ dừng ở 10.000)", async () => {
    const shop = fakeShopee(shopOf(300, 90));
    const r = await read(shop, { readToEnd: true });
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(27_000);
    expect(r.pages).toBe(270); // đúng số trang cần, không trang thừa
    // Cửa sổ cũ nhất (ngày 76 → 90) có được đọc.
    expect(shop.calls.some((c) => c.from === START_90)).toBe(true);
  });

  it("một cửa sổ 15 ngày có 25.005 đơn (hơn 100 trang) → đi tiếp theo con trỏ tới hết", async () => {
    const shop = fakeShopee(shopOf(1667, 15));
    const r = await read(shop, { readToEnd: true, startFrom: END - 15 * DAY });
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(25_005);
    expect(r.pages).toBe(251);
  });

  it("không dựa vào thứ tự sàn trả: cũ trước hay lộn xộn vẫn đủ", async () => {
    for (const order of ["cu-truoc", "lon-xon"] as const) {
      const r = await read(fakeShopee(shopOf(300, 90), { order }), { readToEnd: true });
      expect(r.truncated).toBe(false);
      expect(r.seen.size).toBe(27_000);
    }
  });

  it("mã đơn sàn trả lặp giữa hai trang chỉ đưa cho onPage MỘT lần (khỏi lấy chi tiết lần hai)", async () => {
    const base = fakeShopee(shopOf(40, 15));
    // Trang nào cũng kèm lại 10 mã cuối của trang trước (đơn mới chen vào làm lệch vị trí).
    let prevTail: string[] = [];
    const fetchPage = async (win: { from: number; to: number }, cursor: string | undefined) => {
      const page = await base.fetchPage(win, cursor);
      const sns = [...prevTail, ...page.sns];
      prevTail = page.sns.slice(-10);
      return { ...page, sns };
    };
    const r = await read({ fetchPage, calls: base.calls }, { readToEnd: true, startFrom: END - 15 * DAY });
    expect(r.truncated).toBe(false);
    expect(r.seen.size).toBe(600);
    expect(r.handed).toBe(600);
  });
});

describe("readShopeeOrderRange — chốt chặn bắt VÒNG LẶP, không bắt khối lượng", () => {
  it("sàn báo còn trang với con trỏ lặp → dừng ngay cửa sổ ấy, báo truncated", async () => {
    const shop = fakeShopee(shopOf(30, 15), { glitch: "con-tro-lap" });
    const r = await read(shop, { readToEnd: true, startFrom: END - 15 * DAY });
    expect(r.truncated).toBe(true);
    expect(r.stops).toEqual([{ to: END, why: "con trỏ lặp" }]);
    expect(r.pages).toBe(2); // trang 1 nhận con trỏ, trang 2 thấy con trỏ lặp
  });

  it("con trỏ đổi liên tục nhưng trang nào cũng là đơn đã đọc → dừng sau `maxPages` trang không tiến", async () => {
    const shop = fakeShopee(shopOf(30, 15), { glitch: "noi-dung-lap" });
    const r = await read(shop, { readToEnd: true, startFrom: END - 15 * DAY, maxPages: 5 });
    expect(r.truncated).toBe(true);
    expect(r.stops[0].why).toBe("nhiều trang liền không có đơn mới");
    expect(r.pages).toBe(6); // 1 trang có đơn mới + 5 trang liền không có gì mới
    expect(r.handed).toBe(100); // không đưa lại đơn đã đọc cho tầng lấy chi tiết
  });

  it("sàn báo còn trang mà không đưa con trỏ → truncated, không lặng lẽ coi là đủ", async () => {
    const shop = fakeShopee(shopOf(30, 15), { glitch: "mat-con-tro" });
    const r = await read(shop, { readToEnd: true, startFrom: END - 15 * DAY });
    expect(r.truncated).toBe(true);
    expect(r.stops[0].why).toBe("không có con trỏ trang kế");
    expect(r.seen.size).toBe(100);
  });

  it("một cửa sổ hỏng không làm bỏ các cửa sổ cũ hơn: vẫn đọc tiếp, kết quả vẫn báo truncated", async () => {
    // Chỉ cửa sổ mới nhất hỏng; 5 cửa sổ cũ hơn phải đọc trọn.
    const shop = fakeShopee(shopOf(30, 90), { glitch: "con-tro-lap", glitchIn: END });
    const r = await read(shop, { readToEnd: true });
    expect(r.truncated).toBe(true);
    expect(r.stops).toHaveLength(1);
    expect(r.seen.size).toBe(100 + 5 * 450); // trang đầu của cửa sổ hỏng + 5 cửa sổ trọn
  });
});

describe("readShopeeOrderRange — trục update_time (mốc nước của worker) GIỮ hành vi cũ", () => {
  it("trần trang tính cho CẢ lượt: chạm 100 trang là dừng + truncated, cửa sổ cũ hơn không đọc", async () => {
    const shop = fakeShopee(shopOf(300, 90));
    const r = await read(shop, { readToEnd: false });
    expect(r).toMatchObject({ truncated: true, pages: 100 });
    expect(r.seen.size).toBe(10_000);
    // 4.500 đơn / cửa sổ → dừng giữa cửa sổ thứ ba; cửa sổ cũ nhất chưa đụng tới.
    expect(shop.calls.some((c) => c.from === START_90)).toBe(false);
  });

  it("dưới trần → đọc trọn, không truncated; đưa nguyên trang cho onPage (không lọc mã)", async () => {
    const shop = fakeShopee(shopOf(30, 2));
    const r = await read(shop, { readToEnd: false, startFrom: END - 2 * DAY });
    expect(r).toMatchObject({ truncated: false, pages: 1 });
    expect(r.handed).toBe(60);
  });

  it("chạm trần đúng lúc hết một cửa sổ, còn cửa sổ chưa đọc → truncated", async () => {
    // 2 cửa sổ, mỗi cửa sổ 2 trang; trần 2 trang → cửa sổ đầu đọc trọn, cửa sổ sau chưa đụng.
    const shop = fakeShopee(shopOf(10, 30));
    const r = await read(shop, { readToEnd: false, startFrom: END - 30 * DAY, maxPages: 2 });
    expect(r).toMatchObject({ truncated: true, pages: 2 });
    expect(r.seen.size).toBe(150);
  });
});

// ============================================================
// NGÂN SÁCH TRANG — nạp lịch sử theo mốc (lát 3.10, services/history-cursor.ts)
// Một lượt đọc MỘT cửa sổ với trần số trang. Shopee không trả thời điểm tạo ở danh
// sách → hết ngân sách chỉ báo `truncated` (mốc đứng yên, cửa sổ hẹp lại); đọc hết
// thì không cắt. Dừng vì ngân sách KHÔNG phải dấu hiệu kẹt → không gọi onStop.
// ============================================================
describe("readShopeeOrderRange — ngân sách trang (một cửa sổ)", () => {
  async function readBudget(shop: ReturnType<typeof fakeShopee>, from: number, to: number, pageBudget: number) {
    const seen = new Set<string>();
    const stops: ShopeeReadStop[] = [];
    const r = await readShopeeOrderRange({
      startFrom: from,
      endSec: to,
      maxPages: 100,
      readToEnd: true,
      pageBudget,
      fetchPage: shop.fetchPage,
      onPage: async (sns) => void sns.forEach((sn) => seen.add(sn)),
      onStop: (_w, why) => stops.push(why),
    });
    return { ...r, seen, stops };
  }

  it("cửa sổ vừa ngân sách → đọc hết, không cắt", async () => {
    const shop = fakeShopee(shopOf(200, 15)); // 3.000 đơn = 30 trang
    const r = await readBudget(shop, END - 15 * DAY, END, 40);
    expect(r).toMatchObject({ truncated: false, pages: 30 });
    expect(r.seen.size).toBe(3000);
  });

  it("cửa sổ vượt ngân sách → dừng đúng số trang, truncated, không coi là kẹt", async () => {
    const shop = fakeShopee(shopOf(2000, 15)); // 30.000 đơn = 300 trang
    const r = await readBudget(shop, END - 15 * DAY, END, 40);
    expect(r).toMatchObject({ truncated: true, pages: 40 });
    expect(r.seen.size).toBe(4000);
    expect(r.stops).toEqual([]);
  });

  it("trang cuối của ngân sách cũng là trang cuối của sàn → coi là đọc hết", async () => {
    const shop = fakeShopee(shopOf(200, 15));
    const r = await readBudget(shop, END - 15 * DAY, END, 30);
    expect(r).toMatchObject({ truncated: false, pages: 30 });
  });

  it("hẹp cửa sổ dần cho tới khi vừa ngân sách → vẫn đủ đơn của cả 15 ngày, bất kể thứ tự sàn trả", async () => {
    for (const order of ["moi-truoc", "cu-truoc", "lon-xon"] as const) {
      const all = shopOf(1000, 15); // 1.000 đơn / ngày → 1 ngày = 10 trang
      const shop = fakeShopee(all, { order });
      const seen = new Set<string>();
      let to = END;
      let width = 15 * DAY;
      let guard = 0;
      while (to > END - 15 * DAY && guard++ < 200) {
        const from = Math.max(END - 15 * DAY, to - width);
        const r = await readBudget(shop, from, to, 40);
        r.seen.forEach((sn) => seen.add(sn));
        if (r.truncated) width = Math.floor(width / 2); // mốc đứng yên, hẹp một nửa
        else to = from; // đọc hết → mốc lùi tới đầu cửa sổ
      }
      expect(seen.size).toBe(all.length);
    }
  });
});
