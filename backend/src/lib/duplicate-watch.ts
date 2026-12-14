/**
 * ĐẾM LƯỢT GỌI TRÙNG ĐANG CHẠY — dụng cụ đo, KHÔNG đổi hành vi request (14/12/2026).
 *
 * VÌ SAO (docs/HQ-SUC-KHOE.md mục 14/12/2026, docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.11): hôm 14/12 web chậm vì
 * app điện thoại bắn cùng một request nhiều lần trong một giây (99 / 105 cụm request lớn có bản trùng y hệt) làm
 * 5 kết nối database của web bị chiếm hết. Con số đó phải mò từ dòng `[Đo request]` — dòng này CHỈ ghi request
 * ≥ 5 giây nên lệch về phía request chậm, không cho biết tỷ lệ trên TOÀN BỘ request, và không tách được app đã
 * có bản sửa với app bản cũ. Render gói hiện tại không có nhật ký request.
 *
 * Tệp này đếm, mỗi cửa sổ DUPLICATE_WATCH_WINDOW_MIN phút in MỘT dòng `[Đo trùng]`:
 *   · tổng request theo nguồn: web · app mới (có tiêu đề X-Hubsell-App — app từ bản 14/12/2026) · app cũ · khác
 *     (không có Bearer: webhook của sàn, /health, trang công khai);
 *   · trong đó bao nhiêu lượt GET là "trùng": cùng người (cùng token) + cùng đường dẫn + cùng tham số, tới khi
 *     lượt trước CHƯA trả lời xong;
 *   · ba đường dẫn trùng nhiều nhất.
 * Dùng để: nghiệm thu bản sửa app (app mới phải gần 0 lượt trùng), biết còn bao nhiêu tải đến từ app bản cũ, và
 * có số thật trước khi quyết có gộp lượt trùng ở máy chủ hay không (chưa làm — không làm điều chưa chắc).
 *
 * Sổ nằm trong RAM của từng tiến trình: đây là thước đo, không phải khóa nghiệp vụ / tiền; nhiều instance thì mỗi
 * máy tự in dòng của mình (lượt trùng rơi sang máy khác sẽ không được đếm → số in ra là mức TỐI THIỂU).
 * Token chỉ dùng làm khóa so sánh trong RAM, không bao giờ in ra log.
 *
 * Tắt: DUPLICATE_WATCH=0. Cửa sổ mặc định 10 phút = 144 dòng / ngày / tiến trình (số TỰ CHỌN cho vừa log).
 */

export type CallSource = "web" | "appNew" | "appOld" | "other";

const SOURCES: CallSource[] = ["web", "appNew", "appOld", "other"];
const SOURCE_LABEL: Record<CallSource, string> = { web: "web", appNew: "app mới", appOld: "app cũ", other: "khác" };

/** Trần số đường dẫn khác nhau giữ trong một cửa sổ — quá trần thì dồn vào "(đường dẫn khác)". */
const MAX_PATHS = 200;

type HeaderBag = Record<string, string | string[] | undefined> | undefined;

function header(headers: HeaderBag, name: string): string {
  const v = headers?.[name];
  return typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : "";
}

/** Nguồn của một request, suy từ tiêu đề. */
export function callSourceOf(headers: HeaderBag): CallSource {
  if (!header(headers, "authorization").startsWith("Bearer ")) return "other";
  if (header(headers, "origin")) return "web";
  return header(headers, "x-hubsell-app") ? "appNew" : "appOld";
}

/** Đường dẫn để gom nhóm: bỏ tham số, thay mã bản ghi (cuid / số dài) bằng `:id`. */
export function groupPath(url: string): string {
  const at = url.indexOf("?");
  return (at < 0 ? url : url.slice(0, at)).replace(/\/(c[a-z0-9]{20,}|\d{6,})(?=\/|$)/g, "/:id");
}

const nf = new Intl.NumberFormat("vi-VN");

export interface DuplicateWindow {
  total: Record<CallSource, number>;
  dup: Record<CallSource, number>;
  dupPaths: Map<string, number>;
}

function emptyWindow(): DuplicateWindow {
  return {
    total: { web: 0, appNew: 0, appOld: 0, other: 0 },
    dup: { web: 0, appNew: 0, appOld: 0, other: 0 },
    dupPaths: new Map(),
  };
}

/** null = cửa sổ không có request nào → không in. Tách riêng để test. */
export function formatDuplicateWindow(w: DuplicateWindow, windowMin: number): string | null {
  const total = SOURCES.reduce((s, k) => s + w.total[k], 0);
  if (total === 0) return null;
  const parts = SOURCES.map((k) =>
    k === "other"
      ? `${SOURCE_LABEL[k]} ${nf.format(w.total[k])}`
      : `${SOURCE_LABEL[k]} ${nf.format(w.total[k])} (trùng ${nf.format(w.dup[k])})`
  );
  const top = [...w.dupPaths.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([p, n]) => `${p} ${nf.format(n)}`);
  return (
    `[Đo trùng] ${windowMin} phút: ${nf.format(total)} request — ${parts.join(", ")}` +
    (top.length > 0 ? `; trùng nhiều nhất: ${top.join(" · ")}` : "")
  );
}

export interface DuplicateWatch {
  /** Gọi khi request vào; trả về hàm phải gọi ĐÚNG MỘT LẦN khi request đóng. */
  enter(req: { method: string; url: string; headers: HeaderBag }): () => void;
  /** Số khóa đang giữ (test rò rỉ). */
  size(): number;
}

export function createDuplicateWatch(opts: {
  windowMs: number;
  log: (line: string) => void;
  now?: () => number;
}): DuplicateWatch {
  const now = opts.now ?? Date.now;
  const windowMin = Math.round(opts.windowMs / 60_000);
  const running = new Map<string, number>();
  let win = emptyWindow();
  let winStart = now();

  function roll(t: number): void {
    if (t - winStart < opts.windowMs) return;
    const line = formatDuplicateWindow(win, windowMin);
    if (line) opts.log(line);
    win = emptyWindow();
    winStart = t;
  }

  return {
    enter(req) {
      roll(now());
      const source = callSourceOf(req.headers);
      win.total[source]++;
      if (req.method !== "GET" || source === "other") return () => {};
      const key = `${header(req.headers, "authorization")}\n${req.url}`;
      const before = running.get(key) ?? 0;
      running.set(key, before + 1);
      if (before > 0) {
        win.dup[source]++;
        const path = groupPath(req.url);
        const slot = win.dupPaths.has(path) || win.dupPaths.size < MAX_PATHS ? path : "(đường dẫn khác)";
        win.dupPaths.set(slot, (win.dupPaths.get(slot) ?? 0) + 1);
      }
      let left = false;
      return () => {
        if (left) return;
        left = true;
        const n = running.get(key) ?? 0;
        if (n <= 1) running.delete(key);
        else running.set(key, n - 1);
      };
    },
    size: () => running.size,
  };
}

function windowMsFromEnv(): number {
  const n = Number(process.env.DUPLICATE_WATCH_WINDOW_MIN);
  return (Number.isFinite(n) && n >= 1 ? Math.round(n) : 10) * 60_000;
}

function enabled(): boolean {
  const v = (process.env.DUPLICATE_WATCH ?? "").trim().toLowerCase();
  return v !== "0" && v !== "off";
}

let shared: DuplicateWatch | null = null;

/** Bộ đếm dùng chung của tiến trình (trackInFlight gọi). Tắt bằng env → trả hàm rỗng. */
export function watchDuplicate(req: { method: string; url: string; headers: HeaderBag }): () => void {
  if (!enabled()) return () => {};
  shared ??= createDuplicateWatch({ windowMs: windowMsFromEnv(), log: (line) => console.log(line) });
  return shared.enter(req);
}
