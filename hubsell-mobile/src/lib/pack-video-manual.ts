// ============================================================
// QUAY VIDEO BẰNG MÃ NHẬP TAY (app mobile) — 22/12/2026, docs/VIDEO-DONG-HANG-THIET-KE.md mục 45 (lát D1).
//
// Khách báo: kiện hoàn tem rách / bị dán đè / mất tem thì camera không đọc được mã → app không có cách nào mở
// video. Lát D1 thêm ô nhập mã (màn quay) và nút "Quay video khui" trên từng đơn ở Kho › Đơn hoàn.
//
// Tệp này là phần TÍNH THUẦN (không React, không camera, không mạng) để chạy test được:
//   · chuẩn hóa chuỗi người quay gõ;
//   · từ (mã đã gõ, đơn máy chủ tìm thấy) → video lưu dưới mã nào, in những dòng nào lên hình, những mã nào coi là
//     "cùng kiện" (camera thấy lại thì không cắt video).
// ============================================================

/** Đơn máy chủ trả ở `GET /api/pack-videos/match` — chỉ các trường màn quay của app dùng. */
export interface TemOrder {
  orderId: string;
  orderCode: string;
  channelPlatform: string;
  shopName: string | null;
  items: { name: string; variantName: string | null; quantity: number }[];
  hasReturn: boolean;
  hasPackVideo: boolean;
  hasUnboxVideo: boolean;
  /** Ba trường dưới có từ máy chủ 22/12/2026; máy chủ bản cũ không gửi. */
  trackingCode?: string | null;
  returnTrackingCode?: string | null;
  matchedBy?: "TRACKING" | "RETURN_TRACKING" | "ORDER_CODE" | "RETURN_REQUEST";
}

/**
 * Lúc quay (ISO) của video ĐÃ LƯU gần nhất cho chính mã này, theo loại — máy chủ trả kèm ở `GET /api/pack-videos/match`
 * từ 26/12/2026 (máy chủ bản cũ không gửi). Có cả khi mã không khớp đơn nào: tài khoản Hubsell Packing không có đơn,
 * tem đã quay ở lượt trước chỉ nhận ra được qua đây.
 */
export interface TemRecorded {
  pack: string | null;
  unbox: string | null;
}

/** Mã này đã có video CÙNG LOẠI trên kho chưa → lúc quay của video đó (ISO), chưa có / máy chủ cũ → null. */
export function priorVideoAt(recorded: TemRecorded | null | undefined, kind: "PACK" | "UNBOX"): string | null {
  const at = kind === "UNBOX" ? recorded?.unbox : recorded?.pack;
  return typeof at === "string" && at ? at : null;
}

/** Một video sắp mở bằng mã nhập tay. */
export interface ManualClip {
  /** Mã ghi vào sổ video (cột mã vận đơn) — máy chủ dùng chính mã này để khớp đơn lúc tải lên. */
  uploadCode: string;
  /** Các dòng in lên video dưới ngày giờ. */
  lines: string[];
  /** Mọi mã đã biết của kiện này: camera đọc thấy trong lúc quay thì KHÔNG coi là tem mới. */
  known: string[];
  /** Đơn đã khớp (null = chưa khớp đơn nào). */
  orderId: string | null;
}

/** Máy chủ nhận mã tới 64 ký tự, không khoảng trắng (routes/pack-videos.ts). */
export const TYPED_CODE_MAX = 64;
/** Ngắn hơn ngần này coi như gõ nhầm (số tự chọn — mã đơn / mã vận đơn của ba sàn đều dài hơn 8). */
export const TYPED_CODE_MIN = 4;
/** Phần gốc cắt mỗi dòng in ở 44 ký tự; mã in ra cắt ở 30 — cùng số với `pack-video-overlay.ts`. */
const PRINT_CODE_CHARS = 30;

/** Bỏ mọi khoảng trắng, viết hoa — mã của ba sàn đều là chữ hoa + số. */
export function normalizeTypedCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase().slice(0, TYPED_CODE_MAX);
}

/** Câu báo khi mã chưa dùng được; null = dùng được. */
export function typedCodeProblem(code: string): string | null {
  if (!code) return "Nhập mã vận đơn hoặc mã đơn hàng";
  // Bộ gõ tiếng Việt (Telex / VNI) tự đổi "AS" → "Á", "DD" → "Đ"…: mã có dấu là mã đã bị bộ gõ làm hỏng, không
  // khôi phục lại được → bắt gõ lại thay vì âm thầm tra một mã sai.
  if (/[^\x21-\x7E]/.test(code)) return "Mã có chữ có dấu — chuyển bàn phím sang tiếng Anh rồi gõ lại";
  if (code.length < TYPED_CODE_MIN) return `Mã quá ngắn — cần ít nhất ${TYPED_CODE_MIN} ký tự`;
  return null;
}

const printable = (v: string) => v.replace(/\s+/g, "").slice(0, PRINT_CODE_CHARS);

/**
 * Luật:
 *   · KHÔNG khớp đơn → lưu dưới đúng mã đã gõ, in một dòng "Mã: …" (không biết đó là mã vận đơn hay mã đơn hàng nên
 *     không gọi tên).
 *   · Khớp bằng mã vận đơn (chiều đi / chiều hoàn) hoặc máy chủ bản cũ (không nói khớp bằng gì) → như lúc camera đọc
 *     tem: lưu + in đúng mã đã gõ là "Mã vận đơn".
 *   · Khớp bằng MÃ ĐƠN HÀNG hoặc MÃ YÊU CẦU TRẢ HÀNG → lưu + in mã vận đơn THẬT của đơn (trang Video đóng hàng tìm theo
 *     mã vận đơn); đơn chưa có mã vận đơn thì lưu dưới mã đã gõ và chỉ in dòng "Mã đơn hàng".
 */
export function buildManualClip(typedRaw: string, order: TemOrder | null): ManualClip {
  const typed = normalizeTypedCode(typedRaw);
  if (!order) {
    return { uploadCode: typed, lines: [`Mã: ${printable(typed)}`], known: [typed], orderId: null };
  }
  const tracking = order.trackingCode?.trim() || null;
  const byCarrierCode =
    order.matchedBy === undefined || order.matchedBy === "TRACKING" || order.matchedBy === "RETURN_TRACKING";
  const uploadCode = byCarrierCode ? typed : (tracking ?? typed);
  const lines: string[] = [];
  if (byCarrierCode || tracking) lines.push(`Mã vận đơn: ${printable(uploadCode)}`);
  if (order.orderCode) lines.push(`Mã đơn hàng: ${printable(order.orderCode)}`);
  const known = [typed, uploadCode, tracking, order.returnTrackingCode?.trim() || null, order.orderCode].filter(
    (v, i, all): v is string => Boolean(v) && all.indexOf(v) === i
  );
  return { uploadCode, lines, known, orderId: order.orderId };
}

/**
 * Đang quay video NHẬP TAY mà camera đọc được một mã chưa biết → có cắt sang video mới không?
 * Chỉ cắt khi mã đó tra ra MỘT ĐƠN KHÁC đơn đang quay. Mã không ra đơn nào (tem hoàn hãng dán thêm, mã bưu cục…)
 * hoặc ra chính đơn đang quay thì thuộc về kiện này — kiện nhập tay thường mang đúng những tem như vậy.
 */
export function manualClipShouldCut(currentOrderId: string | null, seen: { orderId: string } | null): boolean {
  return seen !== null && seen.orderId !== currentOrderId;
}
