// ============================================================
// BA MODULE NATIVE của việc in / chia sẻ tệp: expo-print, expo-sharing, expo-file-system — chỉ có từ bản dựng
// 1.5.0. Mã JS có thể tới bản app cũ hơn qua OTA nên nạp bằng require trong try/catch: bản thiếu module thì ô
// đó là null, màn hình ẩn nút — không văng app.
//
// Dùng chung cho in vận đơn (lib/print-labels.ts) và phiếu thanh toán của quầy (lib/print-html.ts).
// ============================================================

export type PrintModule = typeof import("expo-print");
export type SharingModule = typeof import("expo-sharing");
export type FileSystemModule = typeof import("expo-file-system");

export interface PrintNative {
  print: PrintModule | null;
  sharing: SharingModule | null;
  fs: FileSystemModule | null;
}

let cache: PrintNative | null = null;

export function printNative(): PrintNative {
  if (cache) return cache;
  const load = <T,>(fn: () => T): T | null => {
    try {
      return fn();
    } catch {
      return null;
    }
  };
  cache = {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    print: load(() => require("expo-print") as PrintModule),
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sharing: load(() => require("expo-sharing") as SharingModule),
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    fs: load(() => require("expo-file-system") as FileSystemModule),
  };
  return cache;
}
