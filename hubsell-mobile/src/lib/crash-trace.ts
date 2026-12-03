// ============================================================
// NHẬT KÝ LẦN MỞ — phần ĐỤNG MÁY (03/12/2026). Luật + câu chữ: lib/crash-guard.ts.
//
// Cạnh dấu "đang mở dở" của bộ ngắt vòng lặp văng, ghi thêm MỘT dòng: dựng Trang chủ
// lúc nào, JS còn chạy tới giây thứ mấy, việc cuối là gì. Lần mở sau mà dấu còn nằm lại
// thì báo cáo kèm dòng này — phân biệt được "app chết ở giây đầu" với "dấu bị bỏ quên".
//
// MỌI hàm ở đây nuốt lỗi của chính nó — bộ ghi nhật ký không được làm hỏng app thêm.
// ============================================================
import { getItem, setItem } from "@/auth/storage";
import { GUARD_BEATS_S, GUARD_SURVIVE_MS, GUARD_TRACE_KEY, parseGuardTrace, type GuardTrace } from "./crash-guard";

let current: GuardTrace | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];

function save(): void {
  if (!current) return;
  void setItem(GUARD_TRACE_KEY, JSON.stringify(current)).catch(() => {});
}

/** Nhật ký của lần mở TRƯỚC — phải đọc trước khi traceStart ghi đè. */
export async function readPreviousTrace(): Promise<GuardTrace | null> {
  try {
    return parseGuardTrace(await getItem(GUARD_TRACE_KEY));
  } catch {
    return null;
  }
}

/** Trang đầu tiên ghi dấu xong thì mở nhật ký; các trang dựng cùng đợt dùng chung một dòng. */
export function traceStart(): void {
  try {
    const now = Date.now();
    if (current && now - current.at < GUARD_SURVIVE_MS) return;
    timers.forEach(clearTimeout);
    const mine: GuardTrace = { at: now, alive: 0, last: "ghi dấu xong, bắt đầu dựng trang" };
    current = mine;
    save();
    timers = GUARD_BEATS_S.map((s) =>
      setTimeout(() => {
        if (current !== mine) return;
        mine.alive = s;
        save();
      }, s * 1000)
    );
  } catch {
    // như trên
  }
}

/** Ghi việc vừa xảy ra (xóa dấu vì đâu, trang bị gỡ…). Ba trang cùng báo một việc thì ghi một lần. */
export function traceEvent(last: string): void {
  try {
    if (!current || current.last === last) return;
    current.last = last;
    save();
  } catch {
    // như trên
  }
}
