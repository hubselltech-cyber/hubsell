// ============================================================
// BÁO LỖI APP VỀ HUBSELL (02/12/2026) — app tự kể khi nó hỏng, không chờ khách nhắn.
//
// Đi nhờ cửa có sẵn POST /api/support-requests: máy chủ ghi một yêu cầu hỗ trợ đứng
// tên shop và gửi thư cho mọi quản trị nền tảng, HQ thấy ở tab "Yêu cầu hỗ trợ".
// Không cần bản máy chủ mới nên bản app đẩy từ xa dùng được ngay. Dòng đầu luôn là
// "[Báo lỗi tự động từ app]" để HQ lọc khỏi yêu cầu khách tự viết.
//
// Chống dội: cùng một lỗi trên một máy chỉ gửi một lần / 24 giờ, mỗi máy tối đa 3
// báo cáo / ngày (crash-report-text.ts). Gửi hỏng (mất mạng, chưa đăng nhập) thì cất
// lại một bản, lần mở Trang chủ sau gửi tiếp.
//
// MỌI hàm ở đây nuốt lỗi của chính nó — bộ báo lỗi không được làm hỏng app thêm.
// ============================================================
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Updates from "expo-updates";
import { api, currentAuthToken } from "@/api/client";
import { getItem, setItem, deleteItem } from "@/auth/storage";
import {
  buildCrashReport,
  crashFingerprint,
  parseSentLog,
  pruneSentLog,
  shouldSend,
  type CrashReportInput,
} from "./crash-report-text";

// Khóa SecureStore chỉ nhận chữ, số, ".", "-", "_".
const SENT_KEY = "hubsell_crash_sent";
const PENDING_KEY = "hubsell_crash_pending";

/** "Bản app 1.6.0 (cập nhật 02/12 21:05) · ios 26.1 · iPhone 14 Pro". */
function deviceLine(): string {
  try {
    const version = Constants.expoConfig?.version ?? "?";
    let update = "bản gốc";
    if (Platform.OS !== "web" && !Updates.isEmbeddedLaunch && Updates.createdAt instanceof Date) {
      const d = Updates.createdAt;
      const p = (n: number) => String(n).padStart(2, "0");
      update = `cập nhật ${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
    return `Bản app ${version} (${update}) · ${Platform.OS} ${String(Platform.Version)} · ${Device.modelName ?? "?"}`;
  } catch {
    return `Bản app ? · ${Platform.OS}`;
  }
}

async function post(content: string): Promise<boolean> {
  if (!currentAuthToken()) return false;
  try {
    await api("/api/support-requests", { method: "POST", body: { content } });
    return true;
  } catch {
    return false;
  }
}

/** Trong một lần chạy app, mỗi dấu vân chỉ xử lý một lần — chặn vòng lặp lỗi bắn hàng trăm báo cáo. */
const seenThisRun = new Set<string>();

export interface ClientErrorInfo {
  where: string;
  error: unknown;
  componentStack?: string;
  /** Dấu vân tự đặt (mặc định: chỗ + câu lỗi) — khi cùng một câu nhưng thông tin đã khác. */
  fingerprint?: string;
}

/** Gửi một báo cáo lỗi. Không ném, không chờ cũng được. */
export async function reportClientError({ where, error, componentStack, fingerprint: fp }: ClientErrorInfo): Promise<void> {
  try {
    const err = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Lỗi không rõ");
    const fingerprint = fp ?? crashFingerprint(where, err.message);
    if (seenThisRun.has(fingerprint)) return;
    seenThisRun.add(fingerprint);

    const now = Date.now();
    const log = parseSentLog(await getItem(SENT_KEY));
    if (!shouldSend(log, fingerprint, now)) return;

    const input: CrashReportInput = {
      where,
      name: err.name,
      message: err.message,
      stack: err.stack,
      componentStack,
      device: deviceLine(),
    };
    const content = buildCrashReport(input);
    // Ghi sổ TRƯỚC khi gửi: app có chết giữa chừng thì lần sau cũng không gửi lặp.
    await setItem(SENT_KEY, JSON.stringify({ ...pruneSentLog(log, now), [fingerprint]: now }));
    if (!(await post(content))) await setItem(PENDING_KEY, content);
  } catch {
    // bộ báo lỗi không được tự gây lỗi
  }
}

/** Gửi nốt báo cáo lần trước chưa đi được — gọi khi Trang chủ mở (đã đăng nhập, có mạng). */
export async function flushPendingCrashReport(): Promise<void> {
  try {
    const content = await getItem(PENDING_KEY);
    if (!content) return;
    if (await post(content)) await deleteItem(PENDING_KEY);
  } catch {
    // như trên
  }
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler(): GlobalHandler;
  setGlobalHandler(handler: GlobalHandler): void;
}

let installed = false;

/**
 * Bắt lỗi JS lọt ngoài mọi lớp chặn (bấm nút, hẹn giờ, lời hứa…). Bản phát hành trước
 * 02/12 để mặc định của React Native: lỗi "nặng" = tắt app tức thì, không lời nào.
 * Nay: báo về Hubsell rồi GIỮ app sống — màn đang vẽ dở đã có ErrorBoundary đỡ, còn
 * lỗi ở một lần bấm thì bấm lại được, vẫn hơn là mất cả app. Bản dev giữ hộp lỗi đỏ.
 */
export function installGlobalErrorHandler(): void {
  if (installed) return;
  installed = true;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils) return;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, isFatal) => {
    void reportClientError({ where: isFatal ? "toàn app (lỗi nặng)" : "toàn app", error });
    if (__DEV__) previous(error, isFatal);
  });
}
