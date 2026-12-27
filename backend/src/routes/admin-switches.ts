// ============================================================
// HQ — CÔNG TẮC VẬN HÀNH (27/12/2026): xem và đổi các công tắc đổi được lúc đang chạy ngay trên trang HQ, thay cho việc sửa
// bảng platform_switches bằng tay. Router con gắn cùng cửa /api/admin (như admin-health). CHỈ quản trị nền tảng
// (requirePlatformAdmin): một công tắc ở đây tắt được Video đóng hàng của mọi khách.
//
// Luật: chỉ khóa trong RUNTIME_SWITCH_KEYS; giá trị phải qua validateSwitchValue (lib/runtime-switch-spec.ts); mỗi lần
// đổi ghi nhật ký HQ kèm giá trị cũ → mới và lý do. Đổi xong có hiệu lực NGAY ở máy web nhận request này, các tiến
// trình khác trong tối đa một nhịp nạp (RUNTIME_SWITCH_REFRESH_MS).
// ============================================================

import { Router } from "express";
import { requirePlatformAdmin, type AuthRequest } from "../middleware/auth";
import { RUNTIME_SWITCH_KEYS, isRuntimeSwitchKey, readSwitch, type RuntimeSwitchKey } from "../lib/runtime-switches";
import { SWITCH_SPECS, normalizeSwitchValue, switchValueLabel, validateSwitchValue } from "../lib/runtime-switch-spec";
import { RUNTIME_SWITCH_REFRESH_MS, listSwitchRows, writeSwitch, type SwitchRow } from "../services/runtime-switch-store";
import { writeAuditLog } from "../services/platform-audit";

const router = Router();

/** Lý do đổi: bắt buộc, để người sau đọc nhật ký hiểu vì sao. MẶC ĐỊNH TỰ CHỌN cho hai mốc độ dài. */
const NOTE_MIN = 5;
const NOTE_MAX = 300;

function describe(key: RuntimeSwitchKey, row: SwitchRow | undefined) {
  // Đưa về lựa chọn mã thật sự chạy theo (biến để trống → mặc định của công tắc), để HQ không hiện "trống" cho một công
  // tắc đang chạy ở mặc định.
  const envValue = normalizeSwitchValue(key, process.env[key] ?? "");
  const effective = normalizeSwitchValue(key, readSwitch(key));
  return {
    key,
    ...SWITCH_SPECS[key],
    /** Giá trị của biến môi trường trên máy web này (mặc định khi không có dòng đè). */
    envValue,
    envLabel: switchValueLabel(key, envValue),
    /** Dòng đè trong bảng; null = đang theo biến môi trường. */
    override: row ? { value: row.value, note: row.note, updatedBy: row.updatedBy, updatedAt: row.updatedAt } : null,
    /** Giá trị máy web này đang dùng thật. */
    effective,
    effectiveLabel: switchValueLabel(key, effective),
  };
}

// GET /api/admin/switches
router.get("/switches", requirePlatformAdmin, async (_req: AuthRequest, res, next) => {
  try {
    const rows = new Map((await listSwitchRows()).map((r) => [r.key, r]));
    res.json({
      refreshSeconds: RUNTIME_SWITCH_REFRESH_MS / 1000,
      switches: (Object.keys(RUNTIME_SWITCH_KEYS) as RuntimeSwitchKey[]).map((key) => describe(key, rows.get(key))),
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/switches/:key — Body: { value: string | null, note: string }. value null = bỏ dòng đè (về biến môi trường).
router.put("/switches/:key", requirePlatformAdmin, async (req: AuthRequest, res, next) => {
  try {
    const key = String(req.params.key);
    if (!isRuntimeSwitchKey(key)) {
      res.status(404).json({ error: "Không có công tắc này" });
      return;
    }
    const { value, note } = (req.body ?? {}) as { value?: unknown; note?: unknown };
    const reason = typeof note === "string" ? note.trim() : "";
    if (reason.length < NOTE_MIN || reason.length > NOTE_MAX) {
      res.status(400).json({ error: `Ghi lý do đổi (từ ${NOTE_MIN} tới ${NOTE_MAX} ký tự) để người sau đọc nhật ký hiểu vì sao.` });
      return;
    }
    let next_: string | null;
    if (value === null) next_ = null;
    else {
      const v = validateSwitchValue(key, value);
      if (!v.ok) {
        res.status(400).json({ error: v.error });
        return;
      }
      next_ = v.value;
    }
    const before = (await listSwitchRows()).find((r) => r.key === key);
    const effectiveBefore = readSwitch(key);
    await writeSwitch({ key, value: next_, note: reason, updatedBy: req.userId! });
    const after = (await listSwitchRows()).find((r) => r.key === key);
    await writeAuditLog(req, {
      action: next_ === null ? "switch.clear" : "switch.set",
      targetLabel: key,
      detail: {
        from: before ? before.value : null,
        to: next_,
        effectiveFrom: effectiveBefore,
        effectiveTo: readSwitch(key),
        note: reason,
      },
    });
    res.json({ ok: true, switch: describe(key, after) });
  } catch (err) {
    next(err);
  }
});

export default router;
