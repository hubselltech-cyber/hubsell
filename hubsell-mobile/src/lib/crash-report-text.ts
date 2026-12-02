// ============================================================
// SOẠN BÁO CÁO LỖI APP — phần THUẦN (không đụng React Native) để có test.
// Nơi gửi: lib/crash-report.ts. Ra đời 02/12/2026: app của một khách tự tắt ngay
// khi Trang chủ hiện số, hai máy đều bị, mà app không để lại câu lỗi nào.
// ============================================================

/** Trần của POST /api/support-requests là 2.000 ký tự — chừa chỗ cho dấu cắt. */
export const REPORT_MAX = 1900;
/** Cùng một lỗi trên cùng một máy chỉ gửi lại sau ngần này. */
export const REPORT_REPEAT_MS = 24 * 60 * 60 * 1000;
/** Một máy gửi tối đa ngần này báo cáo trong một ngày (máy chủ còn trần 5 yêu cầu đang mở mỗi shop). */
export const REPORT_DAILY_MAX = 3;

export const REPORT_PREFIX = "[Báo lỗi tự động từ app]";

export interface CrashReportInput {
  /** Chỗ xảy ra: "Trang chủ · Tài chính", "toàn app"… */
  where: string;
  /** Câu lỗi (Error.message) hoặc mô tả ("app tắt đột ngột"). */
  message: string;
  /** Tên lớp lỗi (TypeError…). */
  name?: string;
  /** Ngăn xếp JS. */
  stack?: string;
  /** Chuỗi component React dẫn tới chỗ lỗi (componentDidCatch). */
  componentStack?: string;
  /** Dòng mô tả máy + bản app, soạn ở lib/crash-report.ts. */
  device: string;
}

/**
 * Bỏ khoảng trắng thừa đầu dòng của ngăn xếp, giữ `max` dòng đầu. Địa chỉ gói mã
 * (http://…/entry.bundle?…:12:34) rút còn ":12:34" — phần địa chỉ dài ăn hết trần 1.900 ký tự.
 */
function headLines(text: string | undefined, max: number): string {
  if (!text) return "";
  return text
    .split("\n")
    .map((l) => l.trim().replace(/\(?(?:https?|file):\/\/[^\s)]*?(:\d+:\d+)\)?/g, "$1"))
    .filter(Boolean)
    .slice(0, max)
    .join("\n");
}

/**
 * Dấu vân của một lỗi — hai lần văng cùng chỗ, cùng câu lỗi là MỘT lỗi. Số trong câu
 * lỗi đổi thành "#" để "index 3" và "index 7" không thành hai báo cáo.
 */
export function crashFingerprint(where: string, message: string): string {
  return `${where}|${message.replace(/\d+/g, "#").slice(0, 160)}`;
}

/** Nội dung gửi về HQ — người đọc là kỹ thuật Hubsell, nên dòng đầu nói ngay chỗ + câu lỗi. */
export function buildCrashReport(input: CrashReportInput): string {
  const head = `${REPORT_PREFIX} ${input.where}`;
  const what = input.name && input.name !== "Error" ? `${input.name}: ${input.message}` : input.message;
  const parts = [head, what, input.device];
  const comp = headLines(input.componentStack, 8);
  if (comp) parts.push(`Component:\n${comp}`);
  const stack = headLines(input.stack, 12);
  if (stack) parts.push(`Stack:\n${stack}`);
  const text = parts.join("\n\n");
  return text.length > REPORT_MAX ? `${text.slice(0, REPORT_MAX - 1)}…` : text;
}

/** Sổ các báo cáo đã gửi trên máy này: dấu vân → mốc gửi (ms). */
export type SentLog = Record<string, number>;

/** Đọc sổ từ chuỗi đã lưu; hỏng / lạ thì coi như sổ trống. */
export function parseSentLog(raw: string | null): SentLog {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SentLog = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Bỏ các dòng đã quá hạn nhắc lại — sổ không phình mãi. */
export function pruneSentLog(log: SentLog, now: number): SentLog {
  const out: SentLog = {};
  for (const [k, at] of Object.entries(log)) {
    if (now - at < REPORT_REPEAT_MS) out[k] = at;
  }
  return out;
}

/** Có nên gửi báo cáo này không: chưa gửi lỗi này trong 24 giờ VÀ chưa chạm trần trong ngày. */
export function shouldSend(log: SentLog, fingerprint: string, now: number): boolean {
  const live = pruneSentLog(log, now);
  if (fingerprint in live) return false;
  return Object.keys(live).length < REPORT_DAILY_MAX;
}
