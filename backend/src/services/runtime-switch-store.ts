// ============================================================
// CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY — phần chạm database (27/12/2026, lát S5 của
// docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md). Luật + danh sách khóa ở lib/runtime-switches.ts.
//
// Mỗi tiến trình (web, worker) nạp bảng platform_switches lúc khởi động rồi 30 giây một lần: một câu, bảng vài dòng.
// Đổi một công tắc trong bảng có hiệu lực trong tối đa 30 giây ở mọi tiến trình, không khởi động lại gì.
// Nạp hỏng (database bận, bảng chưa có vì chưa chạy migration) thì giữ bản đè đang có và thử lại ở nhịp sau.
// ============================================================

import { onLightLane } from "../lib/light-lane";
import { prisma } from "../lib/prisma";
import { setRuntimeOverrides } from "../lib/runtime-switches";

type Db = Pick<typeof prisma, "$queryRaw">;

/** Nhịp nạp lại. MẶC ĐỊNH TỰ CHỌN: nửa phút là đủ nhanh cho lúc cần bóp một sản phẩm, đủ thưa để không thành tải. */
export const RUNTIME_SWITCH_REFRESH_MS = 30_000;

let warned = false;

/** Nạp một lượt. Trả số thay đổi so với lượt trước; -1 nếu không đọc được (bản đè cũ giữ nguyên). KHÔNG ném. */
export async function refreshRuntimeSwitches(opts: { db?: Db; log?: (line: string) => void } = {}): Promise<number> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const read = (db: Db) => db.$queryRaw<{ key: string; value: string }[]>`SELECT "key", "value" FROM "platform_switches"`;
  let rows: { key: string; value: string }[];
  try {
    // Mặc định đọc qua LÀN NHẸ (lib/light-lane.ts; làn tắt thì là bể chính như trước): bảng vài dòng, chỉ đọc. Lý do:
    // công tắc là đường LÙI lúc sự cố, mà lúc sự cố bể chính kín — đọc trên bể chính thì lệnh lùi chờ chính thứ đang nghẽn.
    rows = opts.db ? await read(opts.db) : await onLightLane("switches.read", (db) => read(db));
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

export interface SwitchRow {
  key: string;
  value: string;
  note: string | null;
  updatedBy: string | null;
  updatedAt: Date;
}

type WriteDb = Pick<typeof prisma, "$queryRaw" | "$executeRaw">;

/** Mọi dòng đè đang có trong bảng (trang HQ). Ném nếu không đọc được: trang HQ phải báo lỗi chứ không hiện "chưa đè gì". */
export async function listSwitchRows(db: Db = prisma): Promise<SwitchRow[]> {
  return db.$queryRaw<SwitchRow[]>`SELECT "key", "value", "note", "updatedBy", "updatedAt" FROM "platform_switches" ORDER BY "key"`;
}

/**
 * Ghi một dòng đè (value là chuỗi, kể cả chuỗi rỗng = ép về trống) hoặc XÓA dòng đè (value null = quay về biến môi
 * trường), rồi nạp lại ngay ở tiến trình này. Tiến trình khác (worker, máy web khác) nhận trong tối đa một nhịp nạp.
 * Người gọi đã kiểm khóa và giá trị (lib/runtime-switch-spec.ts).
 */
export async function writeSwitch(
  input: { key: string; value: string | null; note: string | null; updatedBy: string },
  db: WriteDb = prisma
): Promise<void> {
  if (input.value === null) {
    await db.$executeRaw`DELETE FROM "platform_switches" WHERE "key" = ${input.key}`;
  } else {
    // Cột "updatedAt" là timestamp KHÔNG múi giờ và Prisma đọc nó như giờ UTC. now() (hay một tham số Date) ghi thẳng vào
    // sẽ bị Postgres đổi sang giờ của PHIÊN: phiên đặt múi giờ Việt Nam thì HQ hiện lệch 7 tiếng (thấy ở máy 27/12; có
    // test rào). Ép về giờ UTC ngay trong câu lệnh, không phụ thuộc múi giờ của phiên.
    await db.$executeRaw`
      INSERT INTO "platform_switches" ("key", "value", "note", "updatedBy", "updatedAt")
      VALUES (${input.key}, ${input.value}, ${input.note}, ${input.updatedBy}, (now() AT TIME ZONE 'UTC'))
      ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "note" = EXCLUDED."note",
        "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = EXCLUDED."updatedAt"`;
  }
  await refreshRuntimeSwitches({ db });
}

let timer: NodeJS.Timeout | null = null;

/** Nạp ngay rồi nạp lại theo nhịp. Gọi lại là vô hại. Không chặn khởi động: lượt đầu chạy ngầm. */
export function startRuntimeSwitches(): void {
  if (timer) return;
  void refreshRuntimeSwitches();
  timer = setInterval(() => void refreshRuntimeSwitches(), RUNTIME_SWITCH_REFRESH_MS);
  timer.unref();
}
