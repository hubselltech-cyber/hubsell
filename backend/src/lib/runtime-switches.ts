// ============================================================
// CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY — phần trong bộ nhớ (27/12/2026, lát S5 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// Công tắc vẫn KHAI và có mặc định là biến môi trường như trước. Thêm một lớp ĐÈ: bảng platform_switches
// (services/runtime-switch-store.ts nạp 30 giây một lần). Có dòng đè thì dùng dòng đè, không thì dùng biến môi trường.
// Nhờ vậy bóp / tắt một sản phẩm con không phải khởi động lại tiến trình web.
//
// Luật:
//   · Chỉ các khóa trong RUNTIME_SWITCH_KEYS mới đè được. Khóa lạ trong bảng bị bỏ qua — bảng không phải cửa sau để
//     đổi cấu hình bất kỳ (khóa bí mật, chuỗi kết nối…).
//   · Chỉ công tắc ĐỌC THEO TỪNG LƯỢT mới đưa vào đây. Thứ đọc một lần lúc khởi động (cỡ bể kết nối, vai tiến trình)
//     vẫn là biến môi trường, vì đổi nó phải khởi động lại thật.
//   · Không đọc được bảng thì giữ nguyên bản đè gần nhất; chưa từng đọc được thì chạy theo biến môi trường.
//
// Tệp này thuần, không chạm database: config/* và middleware gọi được mà không kéo Prisma theo.
// ============================================================

/** Các công tắc được phép đè lúc đang chạy, kèm một dòng nghĩa. Thêm công tắc mới thì thêm ở đây. */
export const RUNTIME_SWITCH_KEYS = {
  PACKING_VALVE: "Van tổng của Hubsell Packing: (trống) mở · readonly = không nhận video mới · busy = mọi request nhận 503",
  PACKING_GATE_MODE: "Cổng của Hubsell Packing: (trống) tắt · shadow · on",
  PACK_RATE_LIMIT: "Hạn tốc đường nóng của màn quay: shadow (mặc định) · on · off",
  PACK_VIDEO_GATE: "Ai được dùng Video đóng hàng: all (mặc định) · pilot · off",
  PACKING_SIGNUP_PER_DAY: "Trần số tài khoản Hubsell Packing tạo mới mỗi ngày: (trống) không trần · 0 = đóng đăng ký",
  PACKING_PUBLIC_API_URL: "Địa chỉ API riêng của Hubsell Packing báo cho máy khách (https, tên miền hubsell.vn): (trống) dùng chung địa chỉ với Hubsell",
  ORDER_LIST_PINNED_MODE: "Nhóm đơn ghim của màn Đơn hàng: (trống) / legacy = đường Prisma cũ · shadow = so đường mới ở một phần lượt · sql = đường mới (docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md lát L1)",
  REQUEST_GATE_MODE: "Cổng công bằng theo shop (lib/request-gate.ts): (trống) tắt · shadow = chỉ đếm · on = việc nặng của một shop vượt trần thì xếp hàng trong hàng của chính shop đó",
  REQUEST_GATE_PER_SHOP: "Cổng theo shop: số việc nặng một shop được chạy cùng lúc (trống = mặc định trong mã)",
  REQUEST_GATE_GLOBAL: "Cổng theo shop: số việc nặng cả máy chủ web chạy cùng lúc (trống = mặc định trong mã)",
  SCAN_RESCUE: "Quét mã tra trượt thì xin worker hỏi lại sàn ở nền (services/fast-sync-request.ts): (trống) bật, mặc định · off = chỉ trả lời từ dữ liệu đang có",
  DB_BUDGET_MODE: "Ngân sách kết nối theo shop ở tầng gọi database (lib/db-budget.ts; chỉ có tác dụng khi tiến trình khởi động với DB_BUDGET_WRAP=1): (trống) tắt · shadow = chỉ đếm, in dòng [Bể chính bóng] · on = mỗi shop chạy cùng lúc tối đa DB_BUDGET_PER_SHOP câu trên bể chính, phần vượt chờ trong hàng của chính shop đó",
  DB_BUDGET_PER_SHOP: "Ngân sách kết nối theo shop: số câu một shop được chạy cùng lúc trên bể chính (trống = mặc định trong mã)",
  PLAN_USAGE_MODE: "Số đơn của kỳ trong trạng thái gói (services/plan-usage.ts): (trống) = request tự đếm trên bảng đơn, đường cũ · shadow = worker đếm + ghi lên dòng thuê bao, khách vẫn nhận số đường cũ, so hai số · stored = request chỉ đọc số worker đã ghi",
  HUBSELL_EXPIRED_KEEPS_PACKING: "Gói Hubsell hết hạn thì VẪN quay video bằng số giờ còn lại (giao diện không đổi): (trống) bật, mặc định từ lát 2 · 0 = khóa cả quay video như cũ",
} as const;

export type RuntimeSwitchKey = keyof typeof RUNTIME_SWITCH_KEYS;

export const isRuntimeSwitchKey = (key: string): key is RuntimeSwitchKey =>
  Object.prototype.hasOwnProperty.call(RUNTIME_SWITCH_KEYS, key);

let overrides = new Map<string, string>();

/**
 * Thay toàn bộ bản đè bằng các dòng vừa đọc. Trả danh sách thay đổi (để ghi log); khóa ngoài danh sách cho phép bị bỏ.
 * Dòng có giá trị là chuỗi rỗng VẪN là một bản đè ("ép về trống"), khác với không có dòng.
 */
export function setRuntimeOverrides(rows: readonly { key: string; value: string }[]): { key: string; from: string | null; to: string | null }[] {
  const next = new Map<string, string>();
  for (const r of rows) if (isRuntimeSwitchKey(r.key)) next.set(r.key, r.value);
  const changes: { key: string; from: string | null; to: string | null }[] = [];
  for (const key of new Set([...overrides.keys(), ...next.keys()])) {
    const from = overrides.has(key) ? overrides.get(key)! : null;
    const to = next.has(key) ? next.get(key)! : null;
    if (from !== to) changes.push({ key, from, to });
  }
  overrides = next;
  return changes;
}

/** Bản đè đang có hiệu lực (test, trang HQ). */
export const runtimeOverrides = (): ReadonlyMap<string, string> => overrides;

/**
 * Giá trị của một công tắc. Bản đè chỉ áp khi đọc biến môi trường THẬT của tiến trình; truyền `env` riêng (test, hàm
 * thuần) thì chỉ đọc `env` đó — test không bị bản đè của tiến trình làm lệch.
 */
export function readSwitch(key: RuntimeSwitchKey, env: NodeJS.ProcessEnv = process.env): string {
  if (env === process.env && overrides.has(key)) return overrides.get(key)!;
  return env[key] ?? "";
}
