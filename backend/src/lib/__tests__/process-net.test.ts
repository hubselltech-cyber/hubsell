// Lưới cấp tiến trình (lát S4, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): lỗi không ai bắt được ghi + đếm, không thoát.
import { describe, expect, it } from "vitest";

import { exitOnUnhandledRejection, handleUnhandledRejection } from "../process-net";
import { hourStartMs, scoreboard } from "../request-scoreboard";

const T0 = Date.UTC(2001, 0, 1, 10, 0, 0);

describe("lưới cấp tiến trình", () => {
  it("mặc định: ghi log, đếm lên bảng điểm, KHÔNG thoát", () => {
    scoreboard.drain();
    const logs: string[] = [];
    const exits: number[] = [];
    const err = new Error("việc chạy ngầm quên catch");
    handleUnhandledRejection(err, { env: {}, now: T0, log: (line, e) => logs.push(`${line} ${(e as Error).message}`), exit: (c) => exits.push(c) });
    handleUnhandledRejection("chuỗi trần", { env: {}, now: T0, log: (line) => logs.push(line), exit: (c) => exits.push(c) });
    expect(exits).toEqual([]);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("KHÔNG thoát");
    expect(logs[0]).toContain("việc chạy ngầm quên catch");
    expect(scoreboard.drain().get(hourStartMs(T0))!.unhandledRejections).toBe(2);
  });

  it("UNHANDLED_REJECTION_EXIT=1: vẫn đếm, rồi thoát mã 1 như cũ", () => {
    scoreboard.drain();
    const exits: number[] = [];
    handleUnhandledRejection(new Error("x"), { env: { UNHANDLED_REJECTION_EXIT: "1" }, now: T0, log: () => undefined, exit: (c) => exits.push(c) });
    expect(exits).toEqual([1]);
    expect(scoreboard.drain().get(hourStartMs(T0))!.unhandledRejections).toBe(1);
  });

  it("chỉ đúng giá trị 1 mới bật chế độ thoát", () => {
    expect(exitOnUnhandledRejection({})).toBe(false);
    expect(exitOnUnhandledRejection({ UNHANDLED_REJECTION_EXIT: "true" })).toBe(false);
    expect(exitOnUnhandledRejection({ UNHANDLED_REJECTION_EXIT: " 1 " })).toBe(true);
  });
});
