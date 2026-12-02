// ============================================================
// BÁN TẠI QUẦY — NHẬN RA MÁY QUÉT MÃ VẠCH giữa các phím gõ (lát 1b, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15 điểm 5–8).
//
// Máy quét là một "bàn phím" gõ cực nhanh rồi bấm Enter (hoặc Tab). Người gõ nhanh nhất cũng cách nhau trên
// 50–60 ms mỗi phím; máy quét thường dưới 20 ms. Bộ này nhìn dòng phím toàn trang và nói: "chuỗi vừa rồi là
// một mã quét" — để con trỏ đang ở đâu (ô số lượng, ô tiền, một nút) thì mã vẫn vào giỏ chứ không chui vào ô đó.
//
// Phần THUẦN: nhận (phím, thời điểm), trả trạng thái mới — kiểm thử bằng node:test. Phần gắn vào trang nằm ở
// components/pos/use-pos-scan.ts.
//
// Ba ngưỡng dưới đây là MỨC TỰ CHỌN theo hiểu biết chung về máy quét, CHƯA đo bằng máy quét thật của khách.
// ============================================================

/** Mã ngắn hơn thế này không coi là quét (người gõ nhanh 3–4 phím dễ trùng nhịp). */
export const SCAN_MIN_LENGTH = 6;
/** Khoảng cách TRUNG BÌNH tối đa giữa hai phím của một lượt quét (ms). */
export const SCAN_MAX_AVG_GAP_MS = 35;
/** Im lặng quá ngần này (ms) là hết một lượt phím — lượt sau tính lại từ đầu. */
export const SCAN_IDLE_MS = 80;

export interface ScanState {
  chars: string;
  firstAt: number;
  lastAt: number;
}

export const SCAN_EMPTY: ScanState = { chars: "", firstAt: 0, lastAt: 0 };

export interface ScanKey {
  /** `KeyboardEvent.key`. */
  key: string;
  /** Có giữ Ctrl / Alt / Meta (phím tắt, không phải ký tự của mã). */
  modified: boolean;
  /** Thời điểm phím (ms). */
  at: number;
}

export interface ScanStep {
  state: ScanState;
  /** Có giá trị = vừa kết thúc một lượt quét, đây là mã. */
  scanned: string | null;
  /** true = phím này MỞ ĐẦU một lượt mới (nơi gọi chụp lại ô đang đứng để trả nguyên trạng nếu hóa ra là mã quét). */
  started: boolean;
}

// Phím không sinh ký tự nhưng máy quét vẫn bắn kèm (Shift cho chữ hoa) — bỏ qua, không cắt lượt.
const PASS_THROUGH = new Set(["Shift", "CapsLock"]);

function isScan(state: ScanState, at: number): boolean {
  const n = state.chars.length;
  if (n < SCAN_MIN_LENGTH) return false;
  if (at - state.lastAt > SCAN_IDLE_MS) return false;
  return (state.lastAt - state.firstAt) / (n - 1) <= SCAN_MAX_AVG_GAP_MS;
}

/** Đưa một phím vào. */
export function scanStep(state: ScanState, k: ScanKey): ScanStep {
  if (PASS_THROUGH.has(k.key)) return { state, scanned: null, started: false };
  if (k.modified) return { state: SCAN_EMPTY, scanned: null, started: false };

  if (k.key === "Enter" || k.key === "Tab") {
    return { state: SCAN_EMPTY, scanned: isScan(state, k.at) ? state.chars : null, started: false };
  }
  // Phím điều khiển khác (Backspace, mũi tên, F-key, "Process" của bộ gõ…) → không phải máy quét.
  if (k.key.length !== 1) return { state: SCAN_EMPTY, scanned: null, started: false };

  const fresh = state.chars === "" || k.at - state.lastAt > SCAN_IDLE_MS;
  if (fresh) return { state: { chars: k.key, firstAt: k.at, lastAt: k.at }, scanned: null, started: true };
  return { state: { chars: state.chars + k.key, firstAt: state.firstAt, lastAt: k.at }, scanned: null, started: false };
}

/**
 * Máy quét cấu hình KHÔNG gửi Enter: gọi khi đã im lặng `SCAN_IDLE_MS` sau phím cuối. Chuỗi đang gom đủ dài +
 * đủ nhanh thì coi là mã quét.
 */
export function scanIdle(state: ScanState): ScanStep {
  return { state: SCAN_EMPTY, scanned: isScan(state, state.lastAt) ? state.chars : null, started: false };
}

/** Mã có ký tự ngoài ASCII in được — gần như chắc chắn do bộ gõ tiếng Việt biến đổi chuỗi của máy quét. */
export function hasNonAsciiCode(code: string): boolean {
  return /[^\x20-\x7e]/.test(code);
}
