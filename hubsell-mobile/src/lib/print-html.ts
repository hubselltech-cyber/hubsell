import { Platform } from "react-native";
import { printNative } from "./print-native";

// ============================================================
// IN / GỬI MỘT TRANG HTML DO APP TỰ DỰNG (phiếu thanh toán của quầy — lát A, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 32). Hai lối ra, cùng nết với in vận đơn (lib/print-labels.ts):
//   · GỬI: app dựng tệp PDF từ HTML rồi mở bảng chia sẻ của máy (Zalo, Messenger, lưu tệp…).
//   · IN:  hộp in của hệ điều hành (iPhone: AirPrint · Android: dịch vụ in của máy).
// ⛔ Không nối thẳng máy in phiếu nhiệt ở đây — đó là lát C / D, chờ có máy thật để thử.
//
// Tệp phiếu có tên khách + số điện thoại nên chỉ nằm trong bộ nhớ đệm của app và bị dọn sau KEEP_MS.
// ============================================================

export interface HtmlPrintSupport {
  print: boolean;
  share: boolean;
}

export function htmlPrintSupport(): HtmlPrintSupport {
  if (Platform.OS === "web") {
    // Giả lập web: chỉ có hộp in của trình duyệt (từ đó "Lưu thành PDF" được); không có bảng chia sẻ tệp.
    return { print: typeof document !== "undefined", share: false };
  }
  const n = printNative();
  return { print: Boolean(n.print), share: Boolean(n.print && n.sharing) };
}

const RECEIPT_DIR = "phieu-quay";
const KEEP_MS = 60 * 60 * 1000;
const WEB_FRAME_ID = "hubsell-print-html-frame";

function printOnWeb(html: string): void {
  document.getElementById(WEB_FRAME_ID)?.remove();
  const iframe = document.createElement("iframe");
  iframe.id = WEB_FRAME_ID;
  iframe.title = "In phiếu";
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  iframe.srcdoc = html;
  iframe.onload = () => {
    window.setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    }, 200);
  };
  document.body.appendChild(iframe);
}

/**
 * Mở hộp in của hệ điều hành cho trang HTML.
 *   "opened"    — hộp in đã mở (hệ điều hành không báo người dùng có bấm In hay không, trừ iPhone);
 *   "cancelled" — iPhone: người dùng đóng hộp in mà không in.
 */
export async function printHtml(html: string): Promise<"opened" | "cancelled"> {
  if (Platform.OS === "web") {
    printOnWeb(html);
    return "opened";
  }
  const print = printNative().print;
  if (!print) throw new Error("Bản app này chưa hỗ trợ in — hãy cập nhật app");
  try {
    await print.printAsync({ html });
    return "opened";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (Platform.OS === "ios" && /not complete|cancel/i.test(msg)) return "cancelled";
    throw err;
  }
}

/**
 * Đổi tên tệp PDF vừa dựng (expo-print đặt tên ngẫu nhiên) thành tên đọc được và gom vào một thư mục để dọn.
 * Không đổi được (bản app thiếu expo-file-system, hết chỗ…) thì dùng nguyên tệp gốc — gửi được vẫn hơn tên đẹp.
 */
function renameInCache(uri: string, fileName: string): string {
  const fs = printNative().fs;
  if (!fs) return uri;
  try {
    const dir = new fs.Directory(fs.Paths.cache, RECEIPT_DIR);
    if (!dir.exists) dir.create({ intermediates: true });
    const cutoff = Date.now() - KEEP_MS;
    for (const item of dir.list()) {
      try {
        if (item instanceof fs.File && (item.modificationTime ?? 0) < cutoff) item.delete();
      } catch {
        // tệp đang mở ở app khác — lần sau dọn
      }
    }
    const target = new fs.File(dir, fileName);
    if (target.exists) target.delete();
    const source = new fs.File(uri);
    // Bản đồng bộ: tệp phải nằm ở chỗ mới TRƯỚC khi mở bảng chia sẻ (copy() của Expo 57 là bất đồng bộ).
    source.copySync(target);
    try {
      source.delete();
    } catch {
      // tệp gốc nằm trong bộ nhớ đệm, hệ điều hành tự dọn
    }
    return target.uri;
  } catch {
    return uri;
  }
}

/**
 * Dựng tệp PDF từ HTML rồi mở bảng chia sẻ của máy. Hệ điều hành không cho biết người dùng đã gửi hay đóng bảng.
 * `page` = khổ trang tính bằng điểm (72 điểm = 1 inch).
 */
export async function shareHtmlAsPdf(
  html: string,
  fileName: string,
  page: { width: number; height: number }
): Promise<void> {
  const { print, sharing } = printNative();
  if (Platform.OS === "web" || !print || !sharing) {
    throw new Error("Bản app này chưa hỗ trợ gửi tệp — hãy cập nhật app");
  }
  const made = await print.printToFileAsync({
    html,
    width: page.width,
    height: page.height,
    // iPhone thêm lề mặc định quanh trang; phiếu đã tự có đệm trong HTML. Android đọc lề từ @page trong HTML.
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  const uri = renameInCache(made.uri, fileName);
  await sharing.shareAsync(uri, {
    mimeType: "application/pdf",
    UTI: "com.adobe.pdf",
    dialogTitle: "Gửi phiếu thanh toán",
  });
}
