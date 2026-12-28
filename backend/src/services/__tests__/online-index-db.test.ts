// ============================================================
// DỰNG CHỈ MỤC TRỰC TUYẾN (services/online-index.ts, 28/12/2026) — luật khung giờ, luật chọn việc, và chạy THẬT
// `CREATE INDEX CONCURRENTLY` trên Postgres dev với một bảng tạm: dựng mới, không dựng đôi, gỡ chỉ mục dở dang
// rồi dựng lại, hoãn khi có giao dịch chạy lâu, một lượt chỉ dựng một chỉ mục, khóa tư vấn giữa hai lượt cùng lúc.
// Phần cần database tự BỎ QUA khi không nối được DB dev.
// ============================================================

import "../../integrations/__tests__/load-env";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import {
  BUILD_STATEMENT_TIMEOUT_MS,
  LAST_START_MARGIN_MIN,
  ONLINE_INDEXES,
  ORDER_LIST_CELLS_DEFINITION,
  type OnlineIndexDef,
  buildWindow,
  canStartBuild,
  createIndexSql,
  inBuildWindow,
  onlineIndexLogLine,
  planIndexAction,
  runOnlineIndexBuild,
  vnHourOf,
} from "../online-index";

const at = (vnHour: number, minute = 0) => new Date(Date.UTC(2026, 11, 28, vnHour - 7, minute));
const env = (o: Record<string, string> = {}) => o as NodeJS.ProcessEnv;

describe("dựng chỉ mục trực tuyến — luật (không cần database)", () => {
  it("khung giờ mặc định 03:00–05:00 giờ Việt Nam, tính cả lúc ngày UTC còn là hôm trước", () => {
    expect(vnHourOf(at(3))).toBe(3);
    expect(vnHourOf(new Date("2026-12-27T20:30:00.000Z"))).toBe(3);
    expect(inBuildWindow(at(2, 59), env())).toBe(false);
    expect(inBuildWindow(at(3, 0), env())).toBe(true);
    expect(inBuildWindow(at(4, 59), env())).toBe(true);
    expect(inBuildWindow(at(5, 0), env())).toBe(false);
    expect(inBuildWindow(at(15), env())).toBe(false);
    expect(inBuildWindow(at(23), env())).toBe(false);
  });

  it("đổi khung giờ bằng ONLINE_INDEX_WINDOW; giá trị sai thì về mặc định", () => {
    expect(buildWindow(env({ ONLINE_INDEX_WINDOW: "1-4" }))).toEqual({ from: 1, to: 4 });
    expect(buildWindow(env({ ONLINE_INDEX_WINDOW: " 0 - 24 " }))).toEqual({ from: 0, to: 24 });
    for (const bad of ["", "5-3", "3", "3-25", "ba-nam", "3-3"]) expect(buildWindow(env({ ONLINE_INDEX_WINDOW: bad })), bad).toEqual({ from: 3, to: 5 });
    expect(inBuildWindow(at(15), env({ ONLINE_INDEX_WINDOW: "0-24" }))).toBe(true);
  });

  it("không BẮT ĐẦU trong 30 phút cuối khung; một câu dựng bị cắt ở 45 phút nên không lấn sang giờ bán", () => {
    expect(LAST_START_MARGIN_MIN).toBe(30);
    expect(BUILD_STATEMENT_TIMEOUT_MS).toBe(45 * 60 * 1000);
    expect(canStartBuild(at(3, 0), env())).toBe(true);
    expect(canStartBuild(at(4, 29), env())).toBe(true);
    expect(canStartBuild(at(4, 30), env())).toBe(false);
    expect(canStartBuild(at(4, 59), env())).toBe(false);
    expect(canStartBuild(at(5, 0), env())).toBe(false);
    expect(canStartBuild(at(2, 59), env())).toBe(false);
    expect(canStartBuild(at(0, 20), env({ ONLINE_INDEX_WINDOW: "0-1" }))).toBe(true);
    expect(canStartBuild(at(0, 31), env({ ONLINE_INDEX_WINDOW: "0-1" }))).toBe(false);
  });

  it("chuỗi kết nối không ép được về MỘT kết nối thì dừng ngay, không dựng", async () => {
    const r = await runOnlineIndexBuild({ force: true, env: env({ DATABASE_URL: "day-khong-phai-dia-chi" }) });
    expect(r.kind).toBe("failed");
    expect(r.kind === "failed" && r.error).toContain("một kết nối");
    const none = await runOnlineIndexBuild({ force: true, env: env({}) });
    expect(none.kind).toBe("failed");
  });

  it("chọn việc: chưa có → dựng; dở dang → gỡ rồi dựng lại; hợp lệ → bỏ qua", () => {
    expect(planIndexAction(null)).toBe("build");
    expect(planIndexAction({ valid: false, ready: false })).toBe("rebuild");
    expect(planIndexAction({ valid: false, ready: true })).toBe("rebuild");
    expect(planIndexAction({ valid: true, ready: true })).toBe("skip");
  });

  it("câu dựng luôn CONCURRENTLY + IF NOT EXISTS; tên lạ bị từ chối", () => {
    const def = ONLINE_INDEXES[0];
    expect(createIndexSql(def)).toBe(`CREATE INDEX CONCURRENTLY IF NOT EXISTS "${def.name}" ON "${def.table}" ${def.definition}`);
    expect(() => createIndexSql({ ...def, name: 'x"; DROP TABLE "Order' })).toThrow();
    expect(() => createIndexSql({ ...def, table: "Order; --" })).toThrow();
  });

  it("ngoài khung giờ hoặc đã tắt thì không mở kết nối nào", async () => {
    expect(await runOnlineIndexBuild({ now: at(15), env: env({ DATABASE_URL: "postgresql://khong-co-may-nay.invalid/x" }) })).toEqual({ kind: "outside-window" });
    expect(await runOnlineIndexBuild({ now: at(3), env: env({ ONLINE_INDEX_BUILD_OFF: "1", DATABASE_URL: "postgresql://khong-co-may-nay.invalid/x" }) })).toEqual({ kind: "off" });
  });

  it("MỌI chỉ mục trong danh sách có migration chép đúng định nghĩa, và migration chỉ dựng khi tệp bảng còn nhỏ", () => {
    expect(ONLINE_INDEXES.find((d) => d.name === "Order_list_cells_idx")!.definition).toBe(ORDER_LIST_CELLS_DEFINITION);
    const dir = join(__dirname, "../../../prisma/migrations");
    const migrations = readdirSync(dir).filter((d) => existsSync(join(dir, d, "migration.sql")));
    for (const def of ONLINE_INDEXES) {
      const hit = migrations
        .map((m) => readFileSync(join(dir, m, "migration.sql"), "utf8").replace(/\s+/g, " "))
        .filter((flat) => flat.includes(`CREATE INDEX IF NOT EXISTS "${def.name}" ON "${def.table}" ${def.definition}`));
      expect(hit.length, `${def.name}: phải có đúng một migration chép đúng định nghĩa`).toBe(1);
      expect(hit[0], def.name).toContain(`pg_relation_size('"${def.table}"'::regclass) < 64 * 1024 * 1024`);
      // Không migration nào được dựng chỉ mục này mà không qua rào cỡ bảng.
      expect(hit[0].match(new RegExp(`CREATE INDEX [^;]*"${def.name}"`, "g"))?.length, def.name).toBe(1);
    }
    // Tên không trùng nhau: `IF NOT EXISTS` chỉ nhìn tên.
    expect(new Set(ONLINE_INDEXES.map((d) => d.name)).size).toBe(ONLINE_INDEXES.length);
  });

  it("dòng log: chỉ ghi khi có việc thật", () => {
    expect(onlineIndexLogLine({ kind: "outside-window" })).toBeNull();
    expect(onlineIndexLogLine({ kind: "nothing" })).toBeNull();
    expect(onlineIndexLogLine({ kind: "built", name: "x_idx", rebuilt: true, ms: 12345, sizeBytes: 44 * 1_048_576 })).toContain("12.3 giây, 44.0 MB");
    expect(onlineIndexLogLine({ kind: "busy", name: "x_idx", longTransactions: 2 })).toContain("hoãn");
    expect(onlineIndexLogLine({ kind: "failed", name: "x_idx", error: "boom" })).toContain("LỖI");
    expect(onlineIndexLogLine({ kind: "locked" })).toContain("giữ khóa");
  });
});

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
})();
if (!dbReady) console.log("[online-index-db.test] BỎ QUA phần database: không nối được DB dev");

describe.skipIf(!dbReady)("dựng chỉ mục trực tuyến — chạy thật trên Postgres dev", () => {
  const T = `oi_test_${Date.now()}`;
  const defA: OnlineIndexDef = { name: `${T}_a_idx`, table: T, definition: '("a", "b")', why: "test" };
  const defB: OnlineIndexDef = { name: `${T}_b_idx`, table: T, definition: '("b") WHERE "b" > 5', why: "test" };
  const state = async (name: string) =>
    (
      await prisma.$queryRaw<{ valid: boolean }[]>`
        SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = ${name}`
    )[0]?.valid;

  beforeAll(async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE "${T}" (a text NOT NULL, b int NOT NULL)`);
    await prisma.$executeRawUnsafe(`INSERT INTO "${T}" SELECT 'k' || (g % 50), g % 10 FROM generate_series(1, 5000) g`);
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "${T}"`);
  });

  it("một lượt dựng đúng MỘT chỉ mục còn thiếu; gọi tiếp thì tới cái kế; hết việc thì báo không còn gì", async () => {
    const first = await runOnlineIndexBuild({ force: true, defs: [defA, defB] });
    expect(first).toMatchObject({ kind: "built", name: defA.name, rebuilt: false });
    expect(await state(defA.name)).toBe(true);
    expect(await state(defB.name)).toBeUndefined();

    const second = await runOnlineIndexBuild({ force: true, defs: [defA, defB] });
    expect(second).toMatchObject({ kind: "built", name: defB.name, rebuilt: false });
    expect(await state(defB.name)).toBe(true);

    expect(await runOnlineIndexBuild({ force: true, defs: [defA, defB] })).toEqual({ kind: "nothing" });
  }, 60_000);

  it("chỉ mục DỞ DANG (lượt trước bị cắt) được gỡ rồi dựng lại cho hợp lệ", async () => {
    const name = `${T}_c_idx`;
    // Cách tạo chỉ mục dở dang thật: dựng UNIQUE CONCURRENTLY trên cột có giá trị trùng → lệnh lỗi, để lại chỉ mục INVALID.
    await expect(prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX CONCURRENTLY "${name}" ON "${T}" (a)`)).rejects.toThrow();
    expect(await state(name)).toBe(false);
    const r = await runOnlineIndexBuild({ force: true, defs: [{ name, table: T, definition: '("a")', why: "test" }] });
    expect(r).toMatchObject({ kind: "built", name, rebuilt: true });
    expect(await state(name)).toBe(true);
  }, 60_000);

  /** Mở một giao dịch ở phiên khác và giữ tới khi gọi `release`; trả về khi giao dịch đã THẬT SỰ mở. */
  async function holdTransaction(sql: string) {
    const other = new PrismaClient();
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let opened!: () => void;
    const started = new Promise<void>((r) => (opened = r));
    const done = other.$transaction(
      async (t) => {
        await t.$executeRawUnsafe(sql);
        opened();
        await hold;
      },
      { timeout: 30_000 }
    );
    await started;
    return {
      release,
      finish: async () => {
        release();
        await done;
        await other.$disconnect();
      },
    };
  }

  it("có giao dịch đang chạy lâu thì HOÃN, không dựng gì; giao dịch xong thì lượt sau dựng", async () => {
    const name = `${T}_d_idx`;
    const def: OnlineIndexDef = { name, table: T, definition: '("b", "a")', why: "test" };
    const tx = await holdTransaction(`UPDATE "${T}" SET b = b WHERE a = 'k2'`);
    // Ngưỡng 1 giây + chờ 1,5 giây: giao dịch của test chắc chắn đã "chạy lâu", còn một câu lệnh thoáng qua của tiến
    // trình khác trên database dev thì không bị tính nhầm.
    await new Promise((r) => setTimeout(r, 1500));
    const held = await runOnlineIndexBuild({ force: true, defs: [def], longTransactionSec: 1 });
    expect(held).toMatchObject({ kind: "busy", name });
    expect(await state(name)).toBeUndefined();
    await tx.finish();
    expect(await runOnlineIndexBuild({ force: true, defs: [def] })).toMatchObject({ kind: "built", name });
    expect(await state(name)).toBe(true);
  }, 60_000);

  it("giao dịch vừa mở (dưới ngưỡng) không làm hoãn: lượt dựng chờ nó xong rồi hoàn tất, chỉ mục hợp lệ", async () => {
    const name = `${T}_g_idx`;
    const tx = await holdTransaction(`UPDATE "${T}" SET b = b WHERE a = 'k1'`);
    const building = runOnlineIndexBuild({ force: true, defs: [{ name, table: T, definition: '("a", "b")', why: "test" }] });
    setTimeout(tx.release, 800);
    const r = await building;
    await tx.finish();
    expect(r).toMatchObject({ kind: "built", name });
    expect(await state(name)).toBe(true);
  }, 60_000);

  it("dựng xong thì khóa đã nhả: phiên khác lấy được khóa ngay", async () => {
    const name = `${T}_h_idx`;
    expect(await runOnlineIndexBuild({ force: true, defs: [{ name, table: T, definition: '("b", "a")', why: "test" }] })).toMatchObject({ kind: "built" });
    const got = await prisma.$transaction(async (t) => {
      const rows = await t.$queryRaw<{ got: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('hubsell:online-index')) AS got`;
      return rows[0].got;
    });
    expect(got).toBe(true);
  }, 60_000);

  it("hai lượt chạy cùng lúc: khóa tư vấn chỉ cho một bên làm", async () => {
    const name = `${T}_f_idx`;
    const holder = new PrismaClient();
    await holder.$transaction(
      async (t) => {
        await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hubsell:online-index'))`;
        expect(await runOnlineIndexBuild({ force: true, defs: [{ name, table: T, definition: '("b")', why: "test" }] })).toEqual({ kind: "locked" });
      },
      { timeout: 30_000 }
    );
    await holder.$disconnect();
    expect(await state(name)).toBeUndefined();
  }, 60_000);
});
