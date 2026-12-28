// Luật của cổng công bằng theo shop (lát 2, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md) — phần thuần.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_GATE_LIMITS,
  GateBusyError,
  createGate,
  gateLimits,
  gateMode,
  type Admission,
  type GateLimits,
} from "../request-gate";
import { SWITCH_SPECS } from "../runtime-switch-spec";
import { setRuntimeOverrides } from "../runtime-switches";

const limitsOf = (over: Partial<GateLimits> = {}): GateLimits => ({ ...DEFAULT_GATE_LIMITS, ...over });
/** Cho các promise đã resolve chạy hết phần `.then`. */
const settle = () => new Promise<void>((r) => setImmediate(r));

/** Theo dõi một lượt xin vào: đã vào chưa, bị từ chối vì gì. */
function track(ticket: { ready: Promise<Admission> }) {
  const state: { admission: Admission | null; refused: string | null } = { admission: null, refused: null };
  ticket.ready.then(
    (a) => (state.admission = a),
    (e: GateBusyError) => (state.refused = e.reason)
  );
  return state;
}

afterEach(() => vi.useRealTimers());

describe("biến môi trường", () => {
  it("REQUEST_GATE_MODE: chỉ shadow / on là bật, còn lại là tắt", () => {
    expect(gateMode({})).toBe("off");
    expect(gateMode({ REQUEST_GATE_MODE: "" })).toBe("off");
    expect(gateMode({ REQUEST_GATE_MODE: "1" })).toBe("off");
    expect(gateMode({ REQUEST_GATE_MODE: " Shadow " })).toBe("shadow");
    expect(gateMode({ REQUEST_GATE_MODE: "ON" })).toBe("on");
  });

  it("trần: thiếu / sai / ngoài khoảng thì dùng mặc định", () => {
    expect(gateLimits({})).toEqual(DEFAULT_GATE_LIMITS);
    expect(
      gateLimits({ REQUEST_GATE_PER_SHOP: "3", REQUEST_GATE_GLOBAL: "8", REQUEST_GATE_HQ: "2", REQUEST_GATE_WAIT_MS: "9000", REQUEST_GATE_QUEUE: "12" })
    ).toEqual({ perOwner: 3, global: 8, hq: 2, waitMs: 9000, maxQueue: 12 });
    expect(
      gateLimits({ REQUEST_GATE_PER_SHOP: "0", REQUEST_GATE_GLOBAL: "abc", REQUEST_GATE_HQ: "", REQUEST_GATE_WAIT_MS: "5", REQUEST_GATE_QUEUE: "2.5" })
    ).toEqual(DEFAULT_GATE_LIMITS);
  });
});

describe("trần theo shop", () => {
  it("shop A chỉ chạy cùng lúc 2 lượt; lượt thứ ba chờ; shop B vẫn vào ngay", async () => {
    const gate = createGate(() => limitsOf());
    const a1 = track(gate.acquire("A", "heavy"));
    const a2 = track(gate.acquire("A", "heavy"));
    const a3 = track(gate.acquire("A", "heavy"));
    const b1 = track(gate.acquire("B", "heavy"));
    await settle();
    expect([a1.admission, a2.admission, b1.admission].every(Boolean)).toBe(true);
    expect(a3.admission).toBeNull();
    expect(gate.snapshot()).toEqual({ total: 3, running: { A: 2, B: 1 }, queued: { A: 1 } });

    a1.admission!.release();
    await settle();
    expect(a3.admission).not.toBeNull();
    expect(gate.snapshot()).toEqual({ total: 3, running: { A: 2, B: 1 }, queued: {} });
  });

  it("trong một shop: ai tới trước vào trước", async () => {
    const gate = createGate(() => limitsOf({ perOwner: 1 }));
    const first = track(gate.acquire("A", "heavy"));
    const second = track(gate.acquire("A", "heavy"));
    const third = track(gate.acquire("A", "heavy"));
    await settle();
    first.admission!.release();
    await settle();
    expect(second.admission).not.toBeNull();
    expect(third.admission).toBeNull();
    second.admission!.release();
    await settle();
    expect(third.admission).not.toBeNull();
  });

  it("trả chỗ hai lần cũng chỉ tính một lần", async () => {
    const gate = createGate(() => limitsOf());
    const a = track(gate.acquire("A", "heavy"));
    await settle();
    a.admission!.release();
    a.admission!.release();
    expect(gate.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });

  it("trang HQ dùng trần riêng (1), không dùng trần của shop", async () => {
    const gate = createGate(() => limitsOf());
    const h1 = track(gate.acquire("hq", "hq"));
    const h2 = track(gate.acquire("hq", "hq"));
    await settle();
    expect(h1.admission).not.toBeNull();
    expect(h2.admission).toBeNull();
  });
});

describe("trần cả tiến trình và sự công bằng", () => {
  it("cả máy đã đủ lượt thì shop chưa chạy gì cũng phải chờ", async () => {
    const gate = createGate(() => limitsOf({ global: 3 }));
    const a1 = track(gate.acquire("A", "heavy"));
    track(gate.acquire("A", "heavy"));
    track(gate.acquire("B", "heavy"));
    const c1 = track(gate.acquire("C", "heavy"));
    await settle();
    expect(c1.admission).toBeNull();
    a1.admission!.release();
    await settle();
    expect(c1.admission).not.toBeNull();
  });

  it("có chỗ trống: shop đang chạy ÍT nhất vào trước, kể cả khi shop kia chờ lâu hơn", async () => {
    let clock = 1_000;
    const gate = createGate(() => limitsOf({ perOwner: 3, global: 3 }), () => clock);
    const a = [1, 2, 3].map(() => track(gate.acquire("A", "heavy"))); // A chiếm hết 3 chỗ của máy
    const aWait = track(gate.acquire("A", "heavy")); // A chờ từ sớm
    clock += 5_000;
    const bWait = track(gate.acquire("B", "heavy")); // B tới sau
    await settle();
    expect(aWait.admission).toBeNull();
    expect(bWait.admission).toBeNull();

    clock += 1_000;
    a[0].admission!.release(); // A còn 2 đang chạy, B 0 → B vào trước
    await settle();
    expect(bWait.admission).not.toBeNull();
    expect(bWait.admission!.waitedMs).toBe(1_000);
    expect(aWait.admission).toBeNull();

    a[1].admission!.release();
    await settle();
    expect(aWait.admission).not.toBeNull();
    expect(aWait.admission!.waitedMs).toBe(6_000);
  });

  it("hai shop cùng chạy bằng nhau: ai chờ lâu hơn vào trước", async () => {
    let clock = 0;
    const gate = createGate(() => limitsOf({ perOwner: 1, global: 1 }), () => clock);
    const x = track(gate.acquire("X", "heavy"));
    clock = 10;
    const b = track(gate.acquire("B", "heavy"));
    clock = 20;
    const a = track(gate.acquire("A", "heavy"));
    await settle();
    x.admission!.release();
    await settle();
    expect(b.admission).not.toBeNull();
    expect(a.admission).toBeNull();
  });
});

describe("từ chối", () => {
  it("chờ quá hạn thì bị từ chối và rời hàng; chỗ trống về sau không gọi lại nó", async () => {
    vi.useFakeTimers();
    const gate = createGate(() => limitsOf({ perOwner: 1, waitMs: 5_000 }));
    const first = track(gate.acquire("A", "heavy"));
    const late = track(gate.acquire("A", "heavy"));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(late.refused).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    expect(late.refused).toBe("timeout");
    expect(gate.snapshot().queued).toEqual({});
    first.admission!.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(late.admission).toBeNull();
    expect(gate.snapshot().total).toBe(0);
  });

  it("hàng của shop đã đầy thì từ chối ngay, không chờ", async () => {
    const gate = createGate(() => limitsOf({ perOwner: 1, maxQueue: 2 }));
    track(gate.acquire("A", "heavy"));
    track(gate.acquire("A", "heavy"));
    track(gate.acquire("A", "heavy"));
    const overflow = track(gate.acquire("A", "heavy"));
    const other = track(gate.acquire("B", "heavy"));
    await settle();
    expect(overflow.refused).toBe("queue-full");
    expect(other.admission).not.toBeNull(); // hàng của A đầy không ảnh hưởng B
    expect(gate.snapshot().queued).toEqual({ A: 2 });
  });

  it("khách bỏ khi đang chờ: rời hàng, người sau vẫn được vào khi có chỗ", async () => {
    const gate = createGate(() => limitsOf({ perOwner: 1 }));
    const first = track(gate.acquire("A", "heavy"));
    const goneTicket = gate.acquire("A", "heavy");
    const gone = track(goneTicket);
    const next = track(gate.acquire("A", "heavy"));
    await settle();
    goneTicket.cancel();
    await settle();
    expect(gone.refused).toBe("aborted");
    first.admission!.release();
    await settle();
    expect(gone.admission).toBeNull();
    expect(next.admission).not.toBeNull();
  });

  it("bỏ sau khi ĐÃ vào thì không làm gì: chỗ vẫn giữ tới khi trả", async () => {
    const gate = createGate(() => limitsOf());
    const ticket = gate.acquire("A", "heavy");
    const t = track(ticket);
    await settle();
    ticket.cancel();
    await settle();
    expect(t.refused).toBeNull();
    expect(gate.snapshot().total).toBe(1);
    t.admission!.release();
    expect(gate.snapshot().total).toBe(0);
  });
});

describe("chạy bóng", () => {
  it("observe không giữ ai lại nhưng vẫn đếm đúng số đang chạy", () => {
    const gate = createGate(() => limitsOf({ perOwner: 1, global: 1 }));
    expect(gate.arrival("A")).toEqual({ ownerRunning: 0, totalRunning: 0 });
    const r1 = gate.observe("A");
    const r2 = gate.observe("A");
    const r3 = gate.observe("B");
    expect(gate.arrival("A")).toEqual({ ownerRunning: 2, totalRunning: 3 });
    r1();
    r2();
    r3();
    expect(gate.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });
});

describe("công tắc đổi được lúc đang chạy (28/12/2026, tầng C)", () => {
  afterEach(() => {
    setRuntimeOverrides([]);
    delete process.env.REQUEST_GATE_MODE;
    delete process.env.REQUEST_GATE_PER_SHOP;
    delete process.env.REQUEST_GATE_GLOBAL;
  });

  it("dòng đè trong bảng thắng biến môi trường của tiến trình — bật thật không phải khởi động lại", () => {
    process.env.REQUEST_GATE_MODE = "shadow";
    expect(gateMode()).toBe("shadow");
    setRuntimeOverrides([
      { key: "REQUEST_GATE_MODE", value: "on" },
      { key: "REQUEST_GATE_PER_SHOP", value: "4" },
      { key: "REQUEST_GATE_GLOBAL", value: "5" },
    ]);
    expect(gateMode()).toBe("on");
    expect(gateLimits()).toMatchObject({ perOwner: 4, global: 5, hq: DEFAULT_GATE_LIMITS.hq, waitMs: DEFAULT_GATE_LIMITS.waitMs });
  });

  it("đường lui: dòng đè rỗng ép về TẮT dù biến môi trường đang bật; gỡ dòng đè thì về lại biến môi trường", () => {
    process.env.REQUEST_GATE_MODE = "on";
    setRuntimeOverrides([{ key: "REQUEST_GATE_MODE", value: "" }]);
    expect(gateMode()).toBe("off");
    setRuntimeOverrides([]);
    expect(gateMode()).toBe("on");
  });

  it("dòng đè sai (trần 0, chữ lạ) không làm hỏng cổng: về mặc định trong mã / coi là tắt", () => {
    setRuntimeOverrides([
      { key: "REQUEST_GATE_MODE", value: "bat" },
      { key: "REQUEST_GATE_PER_SHOP", value: "0" },
      { key: "REQUEST_GATE_GLOBAL", value: "nhiều" },
    ]);
    expect(gateMode()).toBe("off");
    expect(gateLimits()).toEqual(DEFAULT_GATE_LIMITS);
  });

  it("truyền env riêng (test, hàm thuần) thì dòng đè của tiến trình không chen vào", () => {
    setRuntimeOverrides([{ key: "REQUEST_GATE_MODE", value: "on" }]);
    expect(gateMode({})).toBe("off");
    expect(gateMode({ REQUEST_GATE_MODE: "shadow" })).toBe("shadow");
  });

  const choicesOf = (key: "REQUEST_GATE_MODE" | "REQUEST_GATE_PER_SHOP" | "REQUEST_GATE_GLOBAL") => {
    const spec = SWITCH_SPECS[key];
    if (spec.kind !== "choice") throw new Error(`${key} phải là công tắc dạng chọn`);
    return spec.choices;
  };

  it("mọi lựa chọn hiện ở HQ đều là giá trị mà cổng hiểu", () => {
    for (const c of choicesOf("REQUEST_GATE_MODE")) {
      expect(gateMode({ REQUEST_GATE_MODE: c.value })).toBe(c.value === "" ? "off" : c.value);
    }
    for (const c of choicesOf("REQUEST_GATE_PER_SHOP")) {
      expect(gateLimits({ REQUEST_GATE_PER_SHOP: c.value }).perOwner).toBe(c.value === "" ? DEFAULT_GATE_LIMITS.perOwner : Number(c.value));
    }
    for (const c of choicesOf("REQUEST_GATE_GLOBAL")) {
      expect(gateLimits({ REQUEST_GATE_GLOBAL: c.value }).global).toBe(c.value === "" ? DEFAULT_GATE_LIMITS.global : Number(c.value));
    }
    // Nhãn "Mặc định trong mã (n)" phải nói đúng con số đang nằm trong mã.
    const label = (k: "REQUEST_GATE_PER_SHOP" | "REQUEST_GATE_GLOBAL") => choicesOf(k).find((c) => c.value === "")!.label;
    expect(label("REQUEST_GATE_PER_SHOP")).toContain(`(${DEFAULT_GATE_LIMITS.perOwner})`);
    expect(label("REQUEST_GATE_GLOBAL")).toContain(`(${DEFAULT_GATE_LIMITS.global})`);
  });
});
