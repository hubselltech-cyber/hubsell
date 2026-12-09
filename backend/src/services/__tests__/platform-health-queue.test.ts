import { describe, expect, it } from "vitest";
import { durableQueueSignal } from "../platform-health";

const q = (name: string, ready = 0, active = 0) => ({ name, ready, deferred: 0, active, failed: 0 });
const idle = [q("evt.auth"), q("evt.dead"), q("evt.order"), q("stock.channel"), q("stock.dead"), q("stock.verify")];
const base = { durableQueueError: null, inboxPending: 0, inboxOldestMin: null };

describe("durableQueueSignal", () => {
  it("hàng đợi trống → xanh", () => {
    const [value, level] = durableQueueSignal({ ...base, durableQueues: idle });
    expect(level).toBe("ok");
    expect(value).toContain("0 việc chờ, 0 đang chạy, 0 trong hàng đợi lỗi");
  });

  it("không đọc được → vàng, kèm lý do khởi động hỏng", () => {
    const [value, level] = durableQueueSignal({
      ...base,
      durableQueues: null,
      durableQueueError: "pg-boss is not installed",
    });
    expect(level).toBe("warn");
    expect(value).toContain("pg-boss is not installed");
  });

  it("có việc trong hàng đợi lỗi → vàng, không tính vào việc chờ", () => {
    const [value, level, hint] = durableQueueSignal({
      ...base,
      durableQueues: idle.map((x) => (x.name === "evt.dead" ? q("evt.dead", 2) : x)),
    });
    expect(level).toBe("warn");
    expect(value).toContain("0 việc chờ");
    expect(value).toContain("2 trong hàng đợi lỗi");
    expect(hint).toContain("hàng đợi lỗi");
  });

  it("việc dồn quá ngưỡng hoặc dòng hộp thư đến chờ quá lâu → đỏ", () => {
    const backlog = durableQueueSignal({
      ...base,
      durableQueues: idle.map((x) => (x.name === "evt.order" ? q("evt.order", 200, 4) : x)),
    });
    expect(backlog[1]).toBe("crit");
    expect(backlog[0]).toContain("đông nhất evt.order: 200");
    const old = durableQueueSignal({ ...base, durableQueues: idle, inboxPending: 3, inboxOldestMin: 30 });
    expect(old[1]).toBe("crit");
    expect(old[0]).toContain("hộp thư đến 3 chờ, cũ nhất 30'");
  });

  describe("tách ngưỡng đối soát tồn (09/12/2026)", () => {
    const withVerify = (ready: number, active = 0) => idle.map((x) => (x.name === "stock.verify" ? q("stock.verify", ready, active) : x));

    it("khách sửa tồn hàng loạt: 659 việc đối soát vừa tới hạn → vẫn xanh, không cộng vào việc chờ", () => {
      const [value, level] = durableQueueSignal({ ...base, durableQueues: withVerify(659, 1), stockVerifyOldestMin: 3 });
      expect(level).toBe("ok");
      expect(value).toContain("0 việc chờ, 1 đang chạy");
      expect(value).toContain("đối soát tồn 659 chờ, trễ nhất 3'");
      expect(value).not.toContain("đông nhất");
    });

    it("đối soát trễ từ 10 phút → vàng, câu gợi ý nói rõ đơn không trễ", () => {
      expect(durableQueueSignal({ ...base, durableQueues: withVerify(5), stockVerifyOldestMin: 9 })[1]).toBe("ok");
      const [value, level, hint] = durableQueueSignal({ ...base, durableQueues: withVerify(557), stockVerifyOldestMin: 60 });
      expect(level).toBe("warn");
      expect(value).toContain("đối soát tồn 557 chờ, trễ nhất 60'");
      expect(hint).toContain("ĐƠN HÀNG KHÔNG TRỄ");
    });

    it("đối soát trễ tới nhịp lưới 6 giờ → đỏ", () => {
      expect(durableQueueSignal({ ...base, durableQueues: withVerify(40), stockVerifyOldestMin: 359 })[1]).toBe("warn");
      expect(durableQueueSignal({ ...base, durableQueues: withVerify(40), stockVerifyOldestMin: 360 })[1]).toBe("crit");
    });

    it("việc đơn dồn vẫn đỏ theo ngưỡng cũ dù đối soát yên, và gợi ý không nói 'đơn không trễ'", () => {
      const [value, level, hint] = durableQueueSignal({
        ...base,
        durableQueues: withVerify(300).map((x) => (x.name === "evt.order" ? q("evt.order", 200, 4) : x)),
        stockVerifyOldestMin: 20,
      });
      expect(level).toBe("crit");
      expect(value).toContain("200 việc chờ");
      expect(value).toContain("đông nhất evt.order: 200");
      expect(hint).not.toContain("KHÔNG TRỄ");
    });

    it("không có việc đối soát tới hạn (null) → xanh, không in tuổi", () => {
      const [value, level] = durableQueueSignal({ ...base, durableQueues: withVerify(0), stockVerifyOldestMin: null });
      expect(level).toBe("ok");
      expect(value).toContain("đối soát tồn 0 chờ ·");
    });

    it("ảnh chụp cũ / không đọc được tuổi (vắng trường) → cộng chung như trước", () => {
      const [value, level] = durableQueueSignal({ ...base, durableQueues: withVerify(557) });
      expect(level).toBe("crit");
      expect(value).toContain("557 việc chờ");
      expect(value).toContain("đông nhất stock.verify: 557");
      expect(value).not.toContain("đối soát tồn");
    });
  });
});
