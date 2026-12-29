// ============================================================
// THƯỚC ĐO LÀN WEBHOOK (29/12/2026, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.11).
//
// Vì sao: tối 27/12/2026 một gian TikTok dồn 332 sự kiện trong khoảng bốn giây; làn 3 kết nối ghi được 79, còn 253 cái
// chờ quá 2 giây (hạn mở giao dịch mặc định của Prisma) nên bị trả 500 (sàn gửi lại đủ sau hai phút, không mất tin).
// Lúc đó làn chỉ ghi được 14–32 sự kiện / giây, lượt gửi lại thì ~150 / giây — và KHÔNG có số nào nói vì sao: chờ kết
// nối lâu hay bản thân giao dịch chậm. Sửa đường nhận tin đơn mà không biết điều đó là sửa mò.
//
// Tệp này chỉ ĐO, không quyết định gì: mỗi 10 phút một dòng tổng — số sự kiện, số lỗi, thời gian CHỜ KẾT NỐI và thời
// gian GIAO DỊCH (trung bình / đỉnh), số sự kiện cùng lúc nhiều nhất, và giây dồn nhất kèm gian chiếm nhiều nhất.
// Số nằm trong RAM của tiến trình web là chấp nhận được vì đây là số đo (như lib/request-scoreboard.ts), không phải
// trạng thái dùng để quyết định. Thuần, không database, đồng hồ truyền vào để test.
// ============================================================

/** Trần số gian được nhớ trong MỘT giây dồn — đủ để tìm gian chiếm nhiều nhất, không phình theo số gian. */
const MAX_SHOPS_PER_SECOND = 200;

export interface IngestSample {
  /** Từ lúc gọi tới lúc giao dịch có kết nối (mili giây). Lượt không bao giờ có kết nối: toàn bộ thời gian chờ. */
  waitMs: number;
  /** Từ lúc có kết nối tới lúc ghi xong (mili giây); 0 nếu chưa có kết nối đã lỗi. */
  workMs: number;
  ok: boolean;
}

interface Window {
  n: number;
  failed: number;
  waitSum: number;
  waitMax: number;
  workSum: number;
  workMax: number;
  peakInFlight: number;
  peakSecond: number;
  peakSecondAt: number;
  peakShop: string;
  peakShopCount: number;
}

const fresh = (): Window => ({
  n: 0,
  failed: 0,
  waitSum: 0,
  waitMax: 0,
  workSum: 0,
  workMax: 0,
  peakInFlight: 0,
  peakSecond: 0,
  peakSecondAt: 0,
  peakShop: "",
  peakShopCount: 0,
});

const hhmmss = (ms: number): string => {
  // Giờ Việt Nam (UTC+7) — cùng giờ với cột thời gian của trang log Render mà anh Trung đọc.
  const d = new Date(ms + 7 * 3600_000);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};

/** Gian chỉ in 5 ký tự cuối mã phía sàn — đủ để tra, không lộ cả mã. */
const shopTail = (shopId: string): string => `…${shopId.slice(-5)}`;

export interface IngestMeter {
  /** Một sự kiện bắt đầu được ghi. */
  enter(shopId: string): void;
  /** Sự kiện đó ghi xong hoặc lỗi. */
  leave(sample: IngestSample): void;
  /** Dòng tổng của cửa sổ vừa qua rồi mở cửa sổ mới; null = không có sự kiện nào. */
  drain(): string | null;
}

export function createIngestMeter(now: () => number = Date.now): IngestMeter {
  let w = fresh();
  let inFlight = 0;
  let sec = -1;
  let secCount = 0;
  let secShops = new Map<string, number>();

  return {
    enter(shopId) {
      inFlight++;
      if (inFlight > w.peakInFlight) w.peakInFlight = inFlight;
      const t = now();
      const s = Math.floor(t / 1000);
      if (s !== sec) {
        sec = s;
        secCount = 0;
        secShops = new Map();
      }
      secCount++;
      if (secShops.has(shopId) || secShops.size < MAX_SHOPS_PER_SECOND) {
        secShops.set(shopId, (secShops.get(shopId) ?? 0) + 1);
      }
      if (secCount > w.peakSecond) {
        w.peakSecond = secCount;
        w.peakSecondAt = s * 1000;
        let top = "";
        let topN = 0;
        for (const [id, n] of secShops) {
          if (n > topN) {
            top = id;
            topN = n;
          }
        }
        w.peakShop = top;
        w.peakShopCount = topN;
      }
    },
    leave(sample) {
      inFlight = Math.max(0, inFlight - 1);
      w.n++;
      if (!sample.ok) w.failed++;
      const wait = Math.max(0, sample.waitMs);
      const work = sample.ok ? Math.max(0, sample.workMs) : 0;
      w.waitSum += wait;
      w.workSum += work;
      if (wait > w.waitMax) w.waitMax = wait;
      if (work > w.workMax) w.workMax = work;
    },
    drain() {
      const done = w;
      w = fresh();
      if (done.n === 0) return null;
      const ok = done.n - done.failed;
      // Chờ: trung bình trên MỌI lượt (lượt lỗi vì hết chỗ chính là lượt chờ lâu nhất). Giao dịch: chỉ lượt ghi xong.
      const waitAvg = Math.round(done.waitSum / done.n);
      const workAvg = ok > 0 ? Math.round(done.workSum / ok) : 0;
      return (
        `[Làn webhook] 10 phút: ${done.n} sự kiện · lỗi ${done.failed}` +
        ` · chờ kết nối tb ${waitAvg} ms / đỉnh ${Math.round(done.waitMax)} ms` +
        ` · giao dịch tb ${workAvg} ms / đỉnh ${Math.round(done.workMax)} ms` +
        ` · cùng lúc nhiều nhất ${done.peakInFlight}` +
        ` · giây dồn nhất ${hhmmss(done.peakSecondAt)} có ${done.peakSecond} sự kiện` +
        (done.peakShop ? ` (gian ${shopTail(done.peakShop)}: ${done.peakShopCount})` : "")
      );
    },
  };
}

/** Thước đo của tiến trình này. */
export const ingestMeter = createIngestMeter();

const LOG_WINDOW_MS = 10 * 60_000;
let timer: ReturnType<typeof setInterval> | null = null;

/** Bật dòng tổng 10 phút (gọi nhiều lần vô hại). Timer unref để không giữ tiến trình sống. */
export function startIngestMeterLog(log: (line: string) => void = console.log): void {
  if (timer) return;
  timer = setInterval(() => {
    const line = ingestMeter.drain();
    if (line) log(line);
  }, LOG_WINDOW_MS);
  timer.unref();
}
