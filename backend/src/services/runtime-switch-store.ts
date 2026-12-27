// ============================================================
// CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY — phần chạm database (27/12/2026, lát S5 của
// docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md). Luật + danh sách khóa ở lib/runtime-switches.ts.
//
// Mỗi tiến trình (web, worker) nạp bảng platform_switches lúc khởi động rồi 30 giây một lần: một câu, bảng vài dòng.
// Đổi một công tắc trong bảng có hiệu lực trong tối đa 30 giây ở mọi tiến trình, không khởi động lại gì.
// Nạp hỏng (database bận, bảng chưa có vì chưa chạy migration) thì giữ bản đè đang có và thử lại ở nhịp sau.
// ============================================================

import { prisma } from "../lib/prisma";
import { setRuntimeOverrides } from "../lib/runtime-switches";

type Db = Pick<typeof prisma, "$queryRaw">;

/** Nhịp nạp lại. MẶC ĐỊNH TỰ CHỌN: nửa phút là đủ nhanh cho lúc cần bóp một sản phẩm, đủ thưa để không thành tải. */
export const RUNTIME_SWITCH_REFRESH_MS = 30_000;

let warned = false;

/** Nạp một lượt. Trả số thay đổi so với lượt trước; -1 nếu không đọc được (bản đè cũ giữ nguyên). KHÔNG ném. */
export async function refreshRuntimeSwitches(opts: { db?: Db; log?: (line: string) => void } = {}): Promise<number> {
  const db = opts.db ?? prisma;
  const log = opts.log ?? ((line: string) => console.log(line));
  let rows: { key: string; value: string }[];
  try {
    rows = await db.$queryRaw<{ key: string; value: string }[]>`SELECT "key", "value" FROM "platform_switches"`;
  } catch (err) {
    if (!warned) {
      warned = true;
      log(`[Công tắc] Chưa đọc được bảng platform_switches, chạy theo biến môi trường / bản đè gần nhất: ${String((err as Error).message).split("\n").pop()}`);
    }
    return -1;
  }
  warned = false;
  const changes = setRuntimeOverrides(rows);
  for (const c of changes) {
    log(`[Công tắc] ${c.key}: ${c.from === null ? "(theo biến môi trường)" : JSON.stringify(c.from)} → ${c.to === null ? "(theo biến môi trường)" : JSON.stringify(c.to)}`);
  }
  return changes.length;
}

let timer: NodeJS.Timeout | null = null;

/** Nạp ngay rồi nạp lại theo nhịp. Gọi lại là vô hại. Không chặn khởi động: lượt đầu chạy ngầm. */
export function startRuntimeSwitches(): void {
  if (timer) return;
  void refreshRuntimeSwitches();
  timer = setInterval(() => void refreshRuntimeSwitches(), RUNTIME_SWITCH_REFRESH_MS);
  timer.unref();
}
