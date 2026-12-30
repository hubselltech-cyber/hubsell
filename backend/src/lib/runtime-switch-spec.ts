// ============================================================
// CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY — bảng mô tả cho trang HQ (27/12/2026).
//
// lib/runtime-switches.ts nói khóa nào được đè; tệp này nói mỗi khóa NHẬN GIÁ TRỊ NÀO, để thẻ "Công tắc vận hành" ở HQ
// hiện đúng lựa chọn và máy chủ từ chối giá trị gõ sai trước khi ghi vào bảng platform_switches. Một giá trị sai ở đây
// không làm hỏng gì (mã đọc công tắc đều coi giá trị lạ là mặc định), nhưng người bấm sẽ tưởng đã bật mà thật ra chưa.
//
// Tệp thuần, không chạm database. Thêm công tắc mới: thêm ở RUNTIME_SWITCH_KEYS rồi thêm một mục ở đây (TypeScript bắt
// thiếu).
// ============================================================

import { cleanPublicApiBase } from "../config/products";
import type { RuntimeSwitchKey } from "./runtime-switches";

export interface SwitchChoice {
  /** Giá trị ghi vào bảng. Chuỗi rỗng = ép về trống. */
  value: string;
  label: string;
}

export type SwitchSpec = {
  label: string;
  /** Một câu: bật lên thì khách gặp gì. */
  help: string;
} & (
  // `emptyMeans`: biến môi trường để TRỐNG thì mã coi là lựa chọn nào (công tắc có mặc định khác "trống").
  | { kind: "choice"; choices: readonly SwitchChoice[]; emptyMeans?: string }
  | { kind: "int"; emptyLabel: string; zeroLabel: string }
  | { kind: "url"; emptyLabel: string }
);

export const SWITCH_SPECS: Record<RuntimeSwitchKey, SwitchSpec> = {
  PACKING_VALVE: {
    label: "Van tổng Hubsell Packing",
    help: "Bóp hoặc tắt cả phần quay video khi nó làm chậm Hubsell. Ảnh hưởng mọi tài khoản đang quay, kể cả khách Hubsell.",
    kind: "choice",
    choices: [
      { value: "", label: "Mở (bình thường)" },
      { value: "readonly", label: "Chỉ xem: không nhận video mới" },
      { value: "busy", label: "Tắt: mọi request nhận báo bận" },
    ],
  },
  PACKING_GATE_MODE: {
    label: "Cổng xếp hàng của Hubsell Packing",
    help: "Giới hạn số request quay video chạy cùng lúc. Chạy bóng chỉ đếm, không chặn ai.",
    kind: "choice",
    choices: [
      { value: "", label: "Tắt" },
      { value: "shadow", label: "Chạy bóng (chỉ đếm)" },
      { value: "on", label: "Bật thật (quá trần thì báo bận)" },
    ],
  },
  PACK_RATE_LIMIT: {
    label: "Hạn tốc màn quay",
    help: "Chặn một máy gọi dồn dập vào đường nóng của màn quay.",
    kind: "choice",
    emptyMeans: "shadow",
    choices: [
      { value: "shadow", label: "Chạy bóng (mặc định, chỉ đếm)" },
      { value: "on", label: "Bật thật" },
      { value: "off", label: "Tắt" },
    ],
  },
  PACK_VIDEO_GATE: {
    label: "Ai được dùng Video đóng hàng",
    help: "Tắt gấp tính năng Video đóng hàng. Chọn Tắt thì MỌI khách không quay, không xem được video.",
    kind: "choice",
    emptyMeans: "all",
    choices: [
      { value: "all", label: "Mọi khách (mặc định)" },
      { value: "pilot", label: "Chỉ nhóm thử" },
      { value: "off", label: "Tắt với mọi khách" },
    ],
  },
  PACKING_SIGNUP_PER_DAY: {
    label: "Trần tài khoản Hubsell Packing mới mỗi ngày",
    help: "Mở bán theo nấc. Chạm trần thì khách thấy \"hôm nay đã đủ số tài khoản mới\". Không ảnh hưởng đăng ký Hubsell.",
    kind: "int",
    emptyLabel: "Không trần",
    zeroLabel: "Đóng đăng ký",
  },
  PACKING_PUBLIC_API_URL: {
    label: "Địa chỉ API riêng của Hubsell Packing",
    help: "Chỉ đặt khi đã dựng dịch vụ riêng cho Packing. Web và app sẽ gọi phần quay video qua địa chỉ này.",
    kind: "url",
    emptyLabel: "Dùng chung địa chỉ với Hubsell",
  },
  ORDER_LIST_PINNED_MODE: {
    label: "Đơn ghim của màn Đơn hàng: đường đọc",
    help: "Cách máy chủ lấy nhóm đơn ghim đầu bảng (xin hủy, hỏa tốc). Khách không thấy khác gì; đường mới đọc ít database hơn. Chạy bóng = vẫn trả theo đường cũ, so thêm đường mới ở một phần lượt. Chỉ có hiệu lực khi chỉ mục Order_list_cells_idx đã dựng xong; chưa có thì vẫn chạy đường cũ.",
    kind: "choice",
    choices: [
      { value: "", label: "Đường cũ" },
      { value: "shadow", label: "Chạy bóng (so hai đường)" },
      { value: "sql", label: "Đường mới" },
    ],
  },
  REQUEST_GATE_MODE: {
    label: "Cổng theo shop: chế độ",
    help: "Giới hạn số báo cáo / danh sách nặng một shop chạy cùng lúc, để một shop mở dồn không làm chậm shop khác. Chạy bóng chỉ đếm. Bật thật: phần vượt trần của CHÍNH shop đó phải chờ, quá 25 giây thì nhận báo bận; shop khác không bị ảnh hưởng. Đổi ở đây có hiệu lực sau khoảng 30 giây, không phải khởi động lại.",
    kind: "choice",
    choices: [
      { value: "", label: "Tắt" },
      { value: "shadow", label: "Chạy bóng (chỉ đếm)" },
      { value: "on", label: "Bật thật (vượt trần thì chờ)" },
    ],
  },
  REQUEST_GATE_PER_SHOP: {
    label: "Cổng theo shop: trần mỗi shop",
    help: "Số báo cáo / danh sách nặng một shop được chạy cùng lúc khi cổng bật thật. Thấp thì chặn lây chắc hơn nhưng màn mở nhiều thẻ của chính shop đó tải lần lượt nên chậm hơn.",
    kind: "choice",
    choices: [
      { value: "", label: "Mặc định trong mã (2)" },
      { value: "2", label: "2" },
      { value: "3", label: "3" },
      { value: "4", label: "4" },
      { value: "6", label: "6" },
      { value: "8", label: "8" },
    ],
  },
  REQUEST_GATE_GLOBAL: {
    label: "Cổng theo shop: trần cả máy chủ",
    help: "Số báo cáo / danh sách nặng cả máy chủ web chạy cùng lúc khi cổng bật thật. Chạm trần thì shop đang chạy ít việc nhất được vào trước. Bể kết nối chính có 5 chỗ.",
    kind: "choice",
    choices: [
      { value: "", label: "Mặc định trong mã (6)" },
      { value: "4", label: "4" },
      { value: "5", label: "5" },
      { value: "6", label: "6" },
      { value: "8", label: "8" },
      { value: "10", label: "10" },
    ],
  },
  SCAN_RESCUE: {
    label: "Quét mã không ra đơn: hỏi lại sàn",
    help: "Mặc định bật: quét mã không ra đơn thì Hubsell trả lời ngay, rồi hỏi lại sàn ở nền (mỗi gian tối đa 5 phút một lượt) và màn quét tự tra lại. Tắt thì chỉ trả lời từ dữ liệu đang có; đơn mới vẫn về theo nhịp đồng bộ thường.",
    kind: "choice",
    choices: [
      { value: "", label: "Bật (mặc định)" },
      { value: "off", label: "Tắt" },
    ],
  },
  DB_BUDGET_MODE: {
    label: "Ngân sách kết nối theo shop: chế độ",
    help: "Giới hạn số câu database một shop chạy cùng lúc trên bể chính của máy chủ web, cộng mọi màn shop đó đang mở, để một shop mở dồn báo cáo không giữ hết kết nối của shop khác. Chạy bóng chỉ đếm và in dòng [Bể chính bóng] mỗi 10 phút. Bật thật: câu vượt trần của CHÍNH shop đó phải chờ, quá 25 giây thì màn đó nhận báo bận. Chỉ có tác dụng khi máy chủ đã khởi động với biến DB_BUDGET_WRAP=1; chưa có biến đó thì chọn gì ở đây cũng như Tắt.",
    kind: "choice",
    choices: [
      { value: "", label: "Tắt" },
      { value: "shadow", label: "Chạy bóng (chỉ đếm)" },
      { value: "on", label: "Bật thật (vượt trần thì chờ)" },
    ],
  },
  DB_BUDGET_PER_SHOP: {
    label: "Ngân sách kết nối theo shop: trần mỗi shop",
    help: "Số câu database một shop được chạy cùng lúc trên bể chính khi ngân sách bật thật. Bể chính có 5 kết nối. Thấp thì chặn lây chắc hơn nhưng màn bắn nhiều câu song song của chính shop đó tải chậm hơn.",
    kind: "choice",
    choices: [
      { value: "", label: "Mặc định trong mã (2)" },
      { value: "1", label: "1" },
      { value: "2", label: "2" },
      { value: "3", label: "3" },
      { value: "4", label: "4" },
    ],
  },
  PLAN_USAGE_MODE: {
    label: "Số đơn của gói: ai đếm",
    help: "Số đơn đã dùng trong kỳ (thanh mức ở trang Gói dịch vụ, chuông 80 % / vượt trần). Đường cũ: mỗi lần khách mở app máy chủ tự đếm lại trên bảng đơn. Đường mới: worker đếm theo lịch từng shop rồi ghi lại, khách mở app chỉ đọc số đã ghi nên không chờ theo khi database bận; số có thể cũ từ 15 phút tới 24 giờ tùy shop còn cách mốc bao xa, trang Gói dịch vụ ghi giờ cập nhật. Chạy bóng = khách vẫn nhận số đường cũ, worker đếm song song để so. Phiếu phí vượt cuối chu kỳ luôn đếm thật, không phụ thuộc công tắc này.",
    kind: "choice",
    choices: [
      { value: "", label: "Đường cũ (request tự đếm)" },
      { value: "shadow", label: "Chạy bóng (so hai số)" },
      { value: "stored", label: "Đường mới (đọc số worker ghi)" },
    ],
  },
  HUBSELL_EXPIRED_KEEPS_PACKING: {
    label: "Hubsell hết hạn thì còn dùng Packing",
    help: "Mặc định bật: tài khoản Hubsell hết hạn vẫn quay và xem video bằng số giờ còn lại; giao diện và màn khóa tính năng nâng cao không đổi. Tắt là về luật cũ: hết hạn thì khóa cả quay video.",
    kind: "choice",
    emptyMeans: "1",
    choices: [
      { value: "1", label: "Bật (mặc định)" },
      { value: "0", label: "Tắt (khóa cả quay video như cũ)" },
    ],
  },
};

/** Trần tự chọn cho ô số: đủ rộng cho mọi nấc mở bán, đủ hẹp để gõ thừa vài số 0 bị bắt. */
export const SWITCH_INT_MAX = 100_000;

/**
 * Kiểm một giá trị sắp ghi cho một công tắc. Trả giá trị đã chuẩn hóa (cắt khoảng trắng, địa chỉ về dạng gốc) hoặc lý do
 * từ chối bằng lời cho người bấm.
 */
export function validateSwitchValue(key: RuntimeSwitchKey, raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Giá trị phải là chữ." };
  const v = raw.trim();
  const spec = SWITCH_SPECS[key];
  if (spec.kind === "choice") {
    return spec.choices.some((c) => c.value === v)
      ? { ok: true, value: v }
      : { ok: false, error: `Giá trị không hợp lệ. Chọn một trong: ${spec.choices.map((c) => c.label).join(" · ")}.` };
  }
  if (spec.kind === "int") {
    if (v === "") return { ok: true, value: "" };
    if (!/^\d{1,6}$/.test(v) || Number(v) > SWITCH_INT_MAX) return { ok: false, error: `Nhập số nguyên từ 0 tới ${SWITCH_INT_MAX.toLocaleString("vi-VN")}, hoặc để trống.` };
    return { ok: true, value: String(Number(v)) };
  }
  if (v === "") return { ok: true, value: "" };
  const clean = cleanPublicApiBase(v);
  return clean ? { ok: true, value: clean } : { ok: false, error: "Địa chỉ phải là https, thuộc tên miền hubsell.vn, không kèm đường dẫn." };
}

/**
 * Đưa một giá trị ĐỌC ĐƯỢC (biến môi trường, dòng đè) về lựa chọn mà mã thật sự chạy theo: cắt khoảng trắng, hạ chữ thường
 * với công tắc dạng chọn, và "trống" → lựa chọn mặc định của công tắc có mặc định khác trống. Giá trị lạ giữ nguyên để lộ ra.
 */
export function normalizeSwitchValue(key: RuntimeSwitchKey, raw: string): string {
  const spec = SWITCH_SPECS[key];
  const v = raw.trim();
  if (spec.kind !== "choice") return v;
  const lower = v.toLowerCase();
  if (spec.choices.some((c) => c.value === lower)) return lower;
  return lower === "" && spec.emptyMeans !== undefined ? spec.emptyMeans : v;
}

/** Nhãn dễ đọc của một giá trị (để ghi nhật ký và hiện "đang là …"). */
export function switchValueLabel(key: RuntimeSwitchKey, raw: string): string {
  const spec = SWITCH_SPECS[key];
  const value = normalizeSwitchValue(key, raw);
  if (spec.kind === "choice") return spec.choices.find((c) => c.value === value)?.label ?? `(giá trị lạ: ${value || "trống"})`;
  if (spec.kind === "int") return value === "" ? spec.emptyLabel : value === "0" ? spec.zeroLabel : `${Number(value).toLocaleString("vi-VN")} mỗi ngày`;
  return value === "" ? spec.emptyLabel : value;
}
