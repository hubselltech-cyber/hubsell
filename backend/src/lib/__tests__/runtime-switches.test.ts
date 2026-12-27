// Công tắc đổi được lúc đang chạy — phần trong bộ nhớ (lát S5, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
import { afterEach, describe, expect, it } from "vitest";

import { packVideoGate } from "../../config/pack-video";
import { productGateMode, productValve } from "../../middleware/product-gate";
import { packRateLimitMode } from "../pack-rate-limit";
import { RUNTIME_SWITCH_KEYS, isRuntimeSwitchKey, readSwitch, runtimeOverrides, setRuntimeOverrides } from "../runtime-switches";

afterEach(() => {
  setRuntimeOverrides([]);
  delete process.env.PACKING_GATE_MODE;
});

describe("bản đè", () => {
  it("có dòng đè thì dùng dòng đè, không thì dùng biến môi trường của tiến trình", () => {
    process.env.PACKING_GATE_MODE = "shadow";
    expect(readSwitch("PACKING_GATE_MODE")).toBe("shadow");
    setRuntimeOverrides([{ key: "PACKING_GATE_MODE", value: "on" }]);
    expect(readSwitch("PACKING_GATE_MODE")).toBe("on");
    setRuntimeOverrides([]);
    expect(readSwitch("PACKING_GATE_MODE")).toBe("shadow");
  });

  it("dòng đè rỗng vẫn là một bản đè: ép công tắc về trống dù biến môi trường đang bật", () => {
    process.env.PACKING_GATE_MODE = "on";
    setRuntimeOverrides([{ key: "PACKING_GATE_MODE", value: "" }]);
    expect(readSwitch("PACKING_GATE_MODE")).toBe("");
    expect(productGateMode("packing")).toBe("off");
  });

  it("truyền env riêng thì KHÔNG áp bản đè của tiến trình (test và hàm thuần không bị lệch)", () => {
    setRuntimeOverrides([{ key: "PACKING_GATE_MODE", value: "on" }]);
    expect(readSwitch("PACKING_GATE_MODE", {})).toBe("");
    expect(readSwitch("PACKING_GATE_MODE", { PACKING_GATE_MODE: "shadow" })).toBe("shadow");
  });

  it("khóa ngoài danh sách cho phép bị bỏ qua — bảng không phải cửa sau để đổi cấu hình bất kỳ", () => {
    const changes = setRuntimeOverrides([
      { key: "JWT_SECRET", value: "x" },
      { key: "DATABASE_URL", value: "postgres://kẻ-xấu" },
      { key: "PACKING_DB_POOL", value: "9" },
      { key: "PACKING_VALVE", value: "busy" },
    ]);
    expect([...runtimeOverrides().keys()]).toEqual(["PACKING_VALVE"]);
    expect(changes).toEqual([{ key: "PACKING_VALVE", from: null, to: "busy" }]);
    expect(isRuntimeSwitchKey("JWT_SECRET")).toBe(false);
    // Cỡ bể kết nối đọc một lần lúc khởi động → cố ý KHÔNG nằm trong danh sách.
    expect(isRuntimeSwitchKey("PACKING_DB_POOL")).toBe(false);
  });

  it("trả đúng danh sách thay đổi giữa hai lượt nạp (để ghi log): thêm, đổi, bỏ", () => {
    setRuntimeOverrides([
      { key: "PACKING_VALVE", value: "busy" },
      { key: "PACK_RATE_LIMIT", value: "on" },
    ]);
    const changes = setRuntimeOverrides([
      { key: "PACKING_VALVE", value: "readonly" },
      { key: "PACKING_GATE_MODE", value: "on" },
    ]);
    // So theo mã ký tự (không theo bảng chữ cái của hệ điều hành) để thứ tự ổn định trên mọi máy.
    expect(changes.sort((a, b) => (a.key < b.key ? -1 : 1))).toEqual([
      { key: "PACKING_GATE_MODE", from: null, to: "on" },
      { key: "PACKING_VALVE", from: "busy", to: "readonly" },
      { key: "PACK_RATE_LIMIT", from: "on", to: null },
    ]);
    expect(setRuntimeOverrides([
      { key: "PACKING_VALVE", value: "readonly" },
      { key: "PACKING_GATE_MODE", value: "on" },
    ])).toEqual([]);
  });

  it("mỗi khóa trong danh sách có một dòng nghĩa", () => {
    for (const [k, v] of Object.entries(RUNTIME_SWITCH_KEYS)) expect(v.length, k).toBeGreaterThan(20);
  });
});

describe("các công tắc của Packing đọc qua lớp đè", () => {
  it("van tổng, cổng, hạn tốc, cổng tính năng đều đổi theo bảng mà không cần đổi biến môi trường", () => {
    expect(productValve("packing")).toBe("open");
    expect(productGateMode("packing")).toBe("off");
    expect(packRateLimitMode()).toBe("shadow");
    expect(packVideoGate()).toBe("all");
    setRuntimeOverrides([
      { key: "PACKING_VALVE", value: "readonly" },
      { key: "PACKING_GATE_MODE", value: "on" },
      { key: "PACK_RATE_LIMIT", value: "on" },
      { key: "PACK_VIDEO_GATE", value: "off" },
    ]);
    expect(productValve("packing")).toBe("readonly");
    expect(productGateMode("packing")).toBe("on");
    expect(packRateLimitMode()).toBe("on");
    expect(packVideoGate()).toBe("off");
  });
});
