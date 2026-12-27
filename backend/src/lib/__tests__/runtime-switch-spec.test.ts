// Bảng mô tả công tắc cho trang HQ (lib/runtime-switch-spec.ts): mỗi khóa nhận đúng giá trị mà mã đọc công tắc hiểu.
import { describe, expect, it } from "vitest";
import { RUNTIME_SWITCH_KEYS, type RuntimeSwitchKey } from "../runtime-switches";
import { SWITCH_INT_MAX, SWITCH_SPECS, normalizeSwitchValue, switchValueLabel, validateSwitchValue } from "../runtime-switch-spec";
import { packRateLimitMode } from "../pack-rate-limit";
import { productGateMode, productValve } from "../../middleware/product-gate";
import { packVideoGate } from "../../config/pack-video";
import { expiredKeepsPacking } from "../../services/entitlements";

const KEYS = Object.keys(RUNTIME_SWITCH_KEYS) as RuntimeSwitchKey[];

describe("Công tắc vận hành — bảng mô tả", () => {
  it("mọi khóa được phép đè đều có mô tả, và không có mô tả thừa", () => {
    expect(Object.keys(SWITCH_SPECS).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(SWITCH_SPECS[key].label.length).toBeGreaterThan(5);
      expect(SWITCH_SPECS[key].help.length).toBeGreaterThan(20);
    }
  });

  it("công tắc dạng chọn: nhận đúng các lựa chọn đã khai, từ chối chữ lạ", () => {
    for (const key of KEYS) {
      const spec = SWITCH_SPECS[key];
      if (spec.kind !== "choice") continue;
      for (const c of spec.choices) expect(validateSwitchValue(key, ` ${c.value} `)).toEqual({ ok: true, value: c.value });
      for (const bad of ["ON", "true", "bật", "2", "shadow2"]) {
        if (spec.choices.some((c) => c.value === bad)) continue;
        expect(validateSwitchValue(key, bad).ok, `${key} ← ${bad}`).toBe(false);
      }
      expect(validateSwitchValue(key, 1 as unknown).ok).toBe(false);
      expect(validateSwitchValue(key, null as unknown).ok).toBe(false);
    }
  });

  it("các lựa chọn khớp với điều mã đọc công tắc thật sự hiểu", () => {
    const env = (key: string, value: string) => ({ [key]: value }) as NodeJS.ProcessEnv;
    // Van tổng
    expect(productValve("packing", env("PACKING_VALVE", ""))).toBe("open");
    expect(productValve("packing", env("PACKING_VALVE", "readonly"))).toBe("readonly");
    expect(productValve("packing", env("PACKING_VALVE", "busy"))).toBe("busy");
    // Cổng
    expect(productGateMode("packing", env("PACKING_GATE_MODE", ""))).toBe("off");
    expect(productGateMode("packing", env("PACKING_GATE_MODE", "shadow"))).toBe("shadow");
    expect(productGateMode("packing", env("PACKING_GATE_MODE", "on"))).toBe("on");
    // Ai được dùng Video đóng hàng
    for (const v of ["all", "pilot", "off"]) expect(packVideoGate(env("PACK_VIDEO_GATE", v))).toBe(v);
    // Luật hết hạn
    expect(expiredKeepsPacking(env("HUBSELL_EXPIRED_KEEPS_PACKING", ""))).toBe(true);
    expect(expiredKeepsPacking(env("HUBSELL_EXPIRED_KEEPS_PACKING", "1"))).toBe(true);
    expect(expiredKeepsPacking(env("HUBSELL_EXPIRED_KEEPS_PACKING", "0"))).toBe(false);
    expect(normalizeSwitchValue("HUBSELL_EXPIRED_KEEPS_PACKING", "")).toBe("1");
    // Mọi lựa chọn của bốn công tắc trên đều đã được thử ở đây:
    expect(SWITCH_SPECS.PACKING_VALVE.kind === "choice" && SWITCH_SPECS.PACKING_VALVE.choices.map((c) => c.value)).toEqual(["", "readonly", "busy"]);
    expect(SWITCH_SPECS.PACKING_GATE_MODE.kind === "choice" && SWITCH_SPECS.PACKING_GATE_MODE.choices.map((c) => c.value)).toEqual(["", "shadow", "on"]);
    expect(SWITCH_SPECS.PACK_VIDEO_GATE.kind === "choice" && SWITCH_SPECS.PACK_VIDEO_GATE.choices.map((c) => c.value)).toEqual(["all", "pilot", "off"]);
  });

  it("trần đăng ký mỗi ngày: số nguyên không âm hoặc trống; chuẩn hóa số có số 0 đứng đầu", () => {
    const k = "PACKING_SIGNUP_PER_DAY";
    expect(validateSwitchValue(k, "")).toEqual({ ok: true, value: "" });
    expect(validateSwitchValue(k, "0")).toEqual({ ok: true, value: "0" });
    expect(validateSwitchValue(k, " 020 ")).toEqual({ ok: true, value: "20" });
    expect(validateSwitchValue(k, String(SWITCH_INT_MAX))).toEqual({ ok: true, value: String(SWITCH_INT_MAX) });
    for (const bad of ["-1", "1.5", "20 tài khoản", "1e3", String(SWITCH_INT_MAX + 1), "9999999"]) expect(validateSwitchValue(k, bad).ok, bad).toBe(false);
    expect(switchValueLabel(k, "")).toBe("Không trần");
    expect(switchValueLabel(k, "0")).toBe("Đóng đăng ký");
    expect(switchValueLabel(k, "20")).toContain("20");
  });

  it("địa chỉ API riêng: chỉ https thuộc hubsell.vn, không kèm đường dẫn; trống = dùng chung", () => {
    const k = "PACKING_PUBLIC_API_URL";
    expect(validateSwitchValue(k, "")).toEqual({ ok: true, value: "" });
    expect(validateSwitchValue(k, "https://packing-api.hubsell.vn/")).toEqual({ ok: true, value: "https://packing-api.hubsell.vn" });
    for (const bad of ["http://packing-api.hubsell.vn", "https://hubsell.vn.evil.com", "https://evil.com", "https://packing-api.hubsell.vn/api", "packing-api.hubsell.vn", "https://user:pw@hubsell.vn"]) {
      expect(validateSwitchValue(k, bad).ok, bad).toBe(false);
    }
  });

  it("biến để trống: hiện đúng lựa chọn mã đang chạy theo, không hiện 'trống' (lỗi thấy khi soi HQ ở máy 27/12)", () => {
    const env = (key: string, value: string) => ({ [key]: value }) as NodeJS.ProcessEnv;
    // Hai công tắc có mặc định khác trống: nhãn của "" phải là nhãn của mặc định, và mặc định đó đúng với mã.
    expect(normalizeSwitchValue("PACK_VIDEO_GATE", "")).toBe(packVideoGate(env("PACK_VIDEO_GATE", "")));
    expect(normalizeSwitchValue("PACK_RATE_LIMIT", "")).toBe(packRateLimitMode(env("PACK_RATE_LIMIT", "")));
    expect(switchValueLabel("PACK_VIDEO_GATE", "")).toContain("Mọi khách");
    expect(switchValueLabel("PACK_RATE_LIMIT", "")).toContain("Chạy bóng");
    // Chữ hoa / khoảng trắng trong biến môi trường: mã đọc không phân biệt, nhãn cũng vậy.
    expect(switchValueLabel("PACKING_GATE_MODE", " Shadow ")).toContain("Chạy bóng");
    // Không công tắc dạng chọn nào còn hiện "giá trị lạ" khi biến để trống.
    for (const key of KEYS) expect(switchValueLabel(key, ""), key).not.toContain("lạ");
  });

  it("nhãn của giá trị lạ (dòng cũ trong bảng) không ném, nói rõ là lạ", () => {
    expect(switchValueLabel("PACKING_VALVE", "nua-chung")).toContain("lạ");
    expect(switchValueLabel("PACKING_VALVE", "")).toContain("Mở");
  });
});
