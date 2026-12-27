// ============================================================
// CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY — phần nạp từ database (lát S5, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md), trên DB dev thật.
//
// Bảng platform_switches là bảng THẬT mà máy chủ dev đang chạy cũng đọc 30 giây một lần. Vì vậy test ghi vào bảng chỉ
// dùng khóa NGOÀI danh sách cho phép (bị bỏ qua khi đọc) — không bao giờ làm đổi hành vi của máy chủ dev. Phần "đè thật"
// kiểm bằng một nguồn đọc giả.
// ============================================================
import "../../integrations/__tests__/load-env";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { prisma } from "../../lib/prisma";
import { readSwitch, runtimeOverrides, setRuntimeOverrides } from "../../lib/runtime-switches";
import { refreshRuntimeSwitches } from "../runtime-switch-store";

const FAKE_KEY = `TEST_ONLY_${Date.now().toString(36).toUpperCase()}`;
const wipe = () => prisma.$executeRaw`DELETE FROM "platform_switches" WHERE "key" LIKE 'TEST_ONLY_%'`;

afterEach(() => {
  setRuntimeOverrides([]);
});
afterAll(wipe);

const fakeDb = (rows: { key: string; value: string }[] | Error) =>
  ({ $queryRaw: () => (rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows)) }) as never;

describe("nạp công tắc", () => {
  it("đọc được bảng thật; khóa lạ trong bảng bị bỏ qua", async () => {
    await prisma.$executeRaw`INSERT INTO "platform_switches" ("key", "value", "note", "updatedBy") VALUES (${FAKE_KEY}, 'x', 'test', 'vitest')`;
    const logs: string[] = [];
    const before = new Map(runtimeOverrides());
    expect(await refreshRuntimeSwitches({ log: (l) => logs.push(l) })).toBeGreaterThanOrEqual(0);
    expect(runtimeOverrides().has(FAKE_KEY)).toBe(false);
    expect(logs.filter((l) => l.includes(FAKE_KEY))).toEqual([]);
    // Bảng thật ở máy dev không được có dòng đè nào do test này thêm.
    expect([...runtimeOverrides().keys()].filter((k) => !before.has(k) && k.startsWith("TEST_ONLY_"))).toEqual([]);
  });

  it("có dòng đè → áp ngay, ghi một dòng log cho mỗi thay đổi; bỏ dòng → về lại biến môi trường", async () => {
    const logs: string[] = [];
    expect(await refreshRuntimeSwitches({ db: fakeDb([{ key: "PACKING_VALVE", value: "busy" }]), log: (l) => logs.push(l) })).toBe(1);
    expect(readSwitch("PACKING_VALVE")).toBe("busy");
    expect(logs).toEqual(['[Công tắc] PACKING_VALVE: (theo biến môi trường) → "busy"']);
    expect(await refreshRuntimeSwitches({ db: fakeDb([{ key: "PACKING_VALVE", value: "busy" }]), log: (l) => logs.push(l) })).toBe(0);
    expect(await refreshRuntimeSwitches({ db: fakeDb([]), log: (l) => logs.push(l) })).toBe(1);
    expect(readSwitch("PACKING_VALVE")).toBe(process.env.PACKING_VALVE ?? "");
    expect(logs[1]).toBe('[Công tắc] PACKING_VALVE: "busy" → (theo biến môi trường)');
  });

  it("không đọc được bảng: không ném, giữ nguyên bản đè gần nhất, chỉ báo một lần", async () => {
    const logs: string[] = [];
    await refreshRuntimeSwitches({ db: fakeDb([{ key: "PACKING_GATE_MODE", value: "on" }]), log: () => undefined });
    const broken = fakeDb(new Error("Timed out fetching a new connection from the connection pool"));
    expect(await refreshRuntimeSwitches({ db: broken, log: (l) => logs.push(l) })).toBe(-1);
    expect(await refreshRuntimeSwitches({ db: broken, log: (l) => logs.push(l) })).toBe(-1);
    expect(readSwitch("PACKING_GATE_MODE")).toBe("on");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("Chưa đọc được bảng platform_switches");
  });
});
