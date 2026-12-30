// ============================================================
// NGÂN SÁCH KẾT NỐI THEO SHOP (lát C4 + C5, lib/db-budget.ts) — lõi thuần, đồng hồ và chế độ truyền vào.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DbBudgetBusyError, createDbBudget, dbBudgetMode, dbBudgetPerShop, type DbBudgetMode } from "../db-budget";

const A = { ownerKey: "owner_aaaaaa", path: "/api/finance/fee-audit" };
const B = { ownerKey: "owner_bbbbbb", path: "/api/orders" };

/** Một câu "đang chạy" do test tự cho xong. */
function job() {
  let done!: (v: string) => void;
  const started = { value: false };
  const exec = () => {
    started.value = true;
    return new Promise<string>((r) => (done = r));
  };
  return { exec, started, finish: (v = "ok") => done(v) };
}

const tick = () => new Promise<void>((r) => setImmediate(r));

function make(mode: DbBudgetMode, perShop = 2, waitMs = 1_000) {
  let m = mode;
  const budget = createDbBudget({ mode: () => m, perShop: () => perShop, waitMs, now: Date.now });
  return { budget, setMode: (x: DbBudgetMode) => (m = x) };
}

describe("công tắc", () => {
  it("chế độ: trống / lạ = tắt; trần: mặc định 2, chỉ nhận số nguyên 1–20", () => {
    expect(dbBudgetMode({})).toBe("off");
    expect(dbBudgetMode({ DB_BUDGET_MODE: "1" })).toBe("off");
    expect(dbBudgetMode({ DB_BUDGET_MODE: " SHADOW" })).toBe("shadow");
    expect(dbBudgetMode({ DB_BUDGET_MODE: "on" })).toBe("on");
    expect(dbBudgetPerShop({})).toBe(2);
    expect(dbBudgetPerShop({ DB_BUDGET_PER_SHOP: "3" })).toBe(3);
    for (const bad of ["0", "-1", "2.5", "abc", "21", ""]) expect(dbBudgetPerShop({ DB_BUDGET_PER_SHOP: bad })).toBe(2);
  });
});

describe("tắt: không đếm, không giữ", () => {
  it("chạy thẳng, không có dòng log", async () => {
    const { budget } = make("off");
    expect(await budget.run(A, false, async () => 7)).toBe(7);
    expect(budget.drainLine()).toBeNull();
    expect(budget.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });
});

describe("chạy bóng: đếm, KHÔNG giữ câu nào", () => {
  it("6 câu của một shop chạy cùng lúc cả 6; dòng log nói đúng số lẽ ra phải chờ theo từng mức trần", async () => {
    const { budget } = make("shadow");
    const jobs = Array.from({ length: 6 }, job);
    const runs = jobs.map((j) => budget.run(A, false, j.exec));
    await tick();
    expect(jobs.every((j) => j.started.value)).toBe(true);
    expect(budget.snapshot()).toEqual({ total: 6, running: { [A.ownerKey]: 6 }, queued: {} });
    jobs.forEach((j) => j.finish());
    await Promise.all(runs);
    expect(budget.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
    const line = budget.drainLine()!;
    expect(line).toContain("[Bể chính bóng] 10 phút: 6 câu của 1 shop");
    expect(line).toContain("cùng lúc nhiều nhất cả máy 6");
    expect(line).toContain("một shop nhiều nhất 6 (…aaaaaa, /api/finance/fee-audit)");
    // Câu thứ 2 tới khi đã có 1 câu chạy, …, câu thứ 6 tới khi đã có 5 → ≥1: 5 câu, ≥2: 4, ≥3: 3, ≥4: 2.
    expect(line).toContain("tới khi shop đã có ≥1/2/3/4 câu đang chạy: 5/4/3/2 (83.3/66.7/50.0/33.3 %)");
    expect(line).not.toContain("phải chờ");
    expect(budget.drainLine()).toBeNull();
  });

  it("câu ngoài request và câu trong giao dịch: chạy thẳng, đếm riêng, không tính vào số của shop", async () => {
    const { budget } = make("shadow");
    await budget.run(undefined, false, async () => 1);
    await budget.run(A, true, async () => 1);
    await budget.run(B, false, async () => 1);
    const line = budget.drainLine()!;
    expect(line).toContain("1 câu của 1 shop");
    expect(line).toContain("trong giao dịch 1 · ngoài request 1");
  });

  it("câu lỗi vẫn trả chỗ", async () => {
    const { budget } = make("shadow");
    await expect(budget.run(A, false, async () => Promise.reject(new Error("hỏng")))).rejects.toThrow("hỏng");
    expect(budget.snapshot().total).toBe(0);
  });
});

describe("bật thật: mỗi shop tối đa N câu cùng lúc, chờ trong hàng của chính shop đó", () => {
  it("trần 2: câu thứ 3 chờ, shop khác không chờ; xong một câu thì người chờ lâu nhất của shop đó vào", async () => {
    const { budget } = make("on", 2);
    const a = Array.from({ length: 4 }, job);
    const runsA = a.map((j) => budget.run(A, false, j.exec));
    const b = job();
    const runB = budget.run(B, false, b.exec);
    await tick();
    expect(a.map((j) => j.started.value)).toEqual([true, true, false, false]);
    expect(b.started.value).toBe(true); // shop B không chờ sau hàng của shop A
    expect(budget.snapshot()).toEqual({ total: 3, running: { [A.ownerKey]: 2, [B.ownerKey]: 1 }, queued: { [A.ownerKey]: 2 } });

    a[1].finish();
    await tick();
    expect(a.map((j) => j.started.value)).toEqual([true, true, true, false]); // đúng thứ tự tới trước
    expect(budget.snapshot().running[A.ownerKey]).toBe(2);

    a[0].finish();
    a[2].finish();
    await tick();
    expect(a[3].started.value).toBe(true);
    a[3].finish();
    b.finish();
    await Promise.all([...runsA, runB]);
    expect(budget.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
    const line = budget.drainLine()!;
    expect(line).toContain("[Bể chính] 10 phút: 5 câu của 2 shop");
    expect(line).toContain("phải chờ 2 câu");
    expect(line).toContain("quá hạn 0");
  });

  it("đã có người của shop đang chờ thì câu mới không chen ngang dù vừa có chỗ", async () => {
    const { budget } = make("on", 1);
    const first = job();
    const second = job();
    const third = job();
    const r1 = budget.run(A, false, first.exec);
    const r2 = budget.run(A, false, second.exec);
    await tick();
    first.finish(); // chỗ được trao cho `second`
    const r3 = budget.run(A, false, third.exec); // tới ngay lúc đó
    await tick();
    expect(second.started.value).toBe(true);
    expect(third.started.value).toBe(false);
    second.finish();
    await tick();
    expect(third.started.value).toBe(true);
    third.finish();
    await Promise.all([r1, r2, r3]);
  });

  describe("quá hạn chờ", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("chờ quá hạn thì ném DbBudgetBusyError, câu KHÔNG chạy, hàng chờ được dọn; câu đang chạy không bị ảnh hưởng", async () => {
      const { budget } = make("on", 1, 500);
      const first = job();
      const late = job();
      const r1 = budget.run(A, false, first.exec);
      const r2 = budget.run(A, false, late.exec);
      const caught = r2.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(501);
      const err = await caught;
      expect(err).toBeInstanceOf(DbBudgetBusyError);
      expect((err as DbBudgetBusyError).code).toBe("DB_BUDGET_BUSY");
      expect(late.started.value).toBe(false);
      expect(budget.snapshot()).toEqual({ total: 1, running: { [A.ownerKey]: 1 }, queued: {} });
      first.finish();
      await r1;
      expect(budget.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
      expect(budget.drainLine()).toContain("quá hạn 1");
    });
  });

  it("đang có người chờ mà công tắc lùi về chạy bóng: người chờ vẫn được chạy, không ai kẹt", async () => {
    const { budget, setMode } = make("on", 1);
    const first = job();
    const waiting = job();
    const r1 = budget.run(A, false, first.exec);
    const r2 = budget.run(A, false, waiting.exec);
    await tick();
    setMode("shadow");
    first.finish();
    await tick();
    expect(waiting.started.value).toBe(true);
    waiting.finish();
    await Promise.all([r1, r2]);
    expect(budget.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });
});
