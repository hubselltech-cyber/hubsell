/**
 * GHI DẤU "ĐÃ IN" CHO CHẮC (13/12/2026 — docs/DONG-GOI-BAN-GIAO.md mục 8).
 *
 * Vì sao có tệp này: trước đây web gửi ĐÚNG MỘT lệnh `/bulk/mark-printed` sau khi mở hộp in và không thử lại.
 * Sáng 13/12 một khách in hai lượt 300 đơn, cả hai lượt lệnh đó không tới được máy chủ (proxy trả 502 đúng phút
 * đó, máy chủ không có dòng log nào) → 300 đơn đã ra giấy vẫn nằm ở "Chưa in phiếu", khách in lại ba lần.
 *
 * Cách làm:
 *   1. GHI NHỚ trước khi gửi: danh sách đơn cần ghi dấu nằm trong localStorage tới khi máy chủ nhận.
 *      Đóng tab / F5 / mất mạng giữa chừng → lần mở trang Đơn hàng kế tiếp ghi bù (flushPendingMarks).
 *   2. THỬ LẠI khi lỗi tạm thời (không tới máy chủ, 408 / 429 / 5xx). Lệnh ghi dấu chỉ đụng đơn CHƯA có dấu
 *      nên gửi lại bao nhiêu lần cũng không sai.
 *   3. Hết lượt thử mà vẫn lỗi → trả danh sách đơn chưa ghi được để giao diện nói ĐÚNG chuyện đang xảy ra
 *      ("đã in, chưa ghi dấu — đừng in lại") kèm nút ghi lại; không ném lỗi như thể "không lấy được vận đơn".
 *
 * Tệp THUẦN (không import api / React) để test bằng node:test; nơi gọi đưa hàm gửi + kho nhớ vào.
 */

/** Trần mỗi lệnh ghi dấu — bằng BULK_MAX của backend (routes/orders.ts). */
export const MARK_CHUNK = 300;

/**
 * Nghỉ trước mỗi lần thử lại (ms) — SỐ TỰ CHỌN: 3 lần thử lại, tổng nghỉ 10 giây. Sự cố 13/12 là máy chủ
 * khựng vài giây; chưa có số đo nào cho biết cần dài hơn.
 */
export const MARK_RETRY_DELAYS_MS = [1000, 3000, 6000];

/** Việc ghi dấu để dành quá ngần này thì bỏ (TỰ CHỌN 24 giờ: qua ngày, kho đã đóng xong mẻ hàng đó). */
export const PENDING_MARK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Trần số đơn nhớ lại (TỰ CHỌN — 10 mẻ in cỡ lớn nhất), tránh localStorage phình khi máy chủ lỗi dài. */
export const PENDING_MARK_MAX_IDS = 3000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface MarkDeps {
  /** Gửi MỘT lệnh ghi dấu (≤ MARK_CHUNK đơn). */
  send(orderIds: string[]): Promise<{ markedPrinted: number }>;
  wait(ms: number): Promise<void>;
  now(): number;
  /** null = không có chỗ nhớ (chế độ ẩn danh chặn localStorage) → vẫn gửi + thử lại, chỉ không ghi bù được. */
  storage: StorageLike | null;
  /** Khóa nhớ — tách theo tài khoản đang đăng nhập (pendingMarkKey). */
  storageKey: string;
}

export interface MarkResult {
  /** Số đơn máy chủ vừa ghi dấu MỚI (đơn đã có dấu từ trước không tính). */
  markedPrinted: number;
  /** Đơn chưa ghi được dấu sau khi đã thử lại — vẫn nằm trong chỗ nhớ để ghi bù. */
  failedIds: string[];
  /** Lỗi cuối cùng gặp phải (để ghi console), không lỗi thì null. */
  error: unknown;
}

export function pendingMarkKey(userId: string | null | undefined): string {
  return `hubsell.print.pendingMarks.${userId || "anon"}`;
}

/** Lỗi đáng thử lại: không có phản hồi HTTP (status 0 / TypeError), 408, 429, 5xx. 400 / 401 / 403 thì không. */
export function isRetryableMarkError(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== "number") return true; // lỗi thô của fetch
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

interface PendingRow {
  id: string;
  at: number;
}

function readPending(storage: StorageLike | null, key: string, now: number): PendingRow[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const rows = JSON.parse(raw) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows.filter(
      (r): r is PendingRow =>
        Boolean(r) &&
        typeof (r as PendingRow).id === "string" &&
        typeof (r as PendingRow).at === "number" &&
        now - (r as PendingRow).at <= PENDING_MARK_MAX_AGE_MS
    );
  } catch {
    return [];
  }
}

function writePending(storage: StorageLike | null, key: string, rows: PendingRow[]): void {
  if (!storage) return;
  try {
    if (rows.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(rows.slice(-PENDING_MARK_MAX_IDS)));
  } catch {
    // hết chỗ / bị chặn — bỏ qua, lượt gửi vẫn chạy
  }
}

/** Đơn còn chờ ghi dấu trong máy này (đã bỏ mục quá hạn). */
export function loadPendingMarks(deps: Pick<MarkDeps, "storage" | "storageKey" | "now">): string[] {
  return readPending(deps.storage, deps.storageKey, deps.now()).map((r) => r.id);
}

function rememberPending(deps: MarkDeps, ids: string[]): void {
  const now = deps.now();
  const rows = readPending(deps.storage, deps.storageKey, now);
  const known = new Set(rows.map((r) => r.id));
  for (const id of ids) if (!known.has(id)) rows.push({ id, at: now });
  writePending(deps.storage, deps.storageKey, rows);
}

function forgetPending(deps: MarkDeps, ids: string[]): void {
  const drop = new Set(ids);
  const rows = readPending(deps.storage, deps.storageKey, deps.now()).filter((r) => !drop.has(r.id));
  writePending(deps.storage, deps.storageKey, rows);
}

/**
 * Ghi dấu đã in cho `orderIds`: nhớ lại trước, gửi từng lệnh ≤ MARK_CHUNK đơn, lỗi tạm thời thì thử lại.
 * KHÔNG ném lỗi — đơn chưa ghi được nằm ở `failedIds` (và vẫn trong chỗ nhớ).
 */
export async function markPrintedReliably(orderIds: string[], deps: MarkDeps): Promise<MarkResult> {
  const ids = [...new Set(orderIds)];
  const out: MarkResult = { markedPrinted: 0, failedIds: [], error: null };
  if (ids.length === 0) return out;
  rememberPending(deps, ids);

  for (let i = 0; i < ids.length; i += MARK_CHUNK) {
    const chunk = ids.slice(i, i + MARK_CHUNK);
    let done = false;
    for (let attempt = 0; attempt <= MARK_RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) await deps.wait(MARK_RETRY_DELAYS_MS[attempt - 1]);
      try {
        const r = await deps.send(chunk);
        out.markedPrinted += Number(r?.markedPrinted) || 0;
        done = true;
        break;
      } catch (err) {
        out.error = err;
        if (!isRetryableMarkError(err)) break;
      }
    }
    if (done) forgetPending(deps, chunk);
    else out.failedIds.push(...chunk);
  }
  return out;
}

/**
 * Ghi bù những đơn lượt in trước chưa ghi được dấu (gọi khi mở trang Đơn hàng). Trả số đơn vừa ghi mới.
 * Không có gì chờ → không gọi máy chủ.
 */
export async function flushPendingMarks(deps: MarkDeps): Promise<MarkResult> {
  const ids = loadPendingMarks(deps);
  if (ids.length === 0) return { markedPrinted: 0, failedIds: [], error: null };
  return markPrintedReliably(ids, deps);
}
