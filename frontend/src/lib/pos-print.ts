// ============================================================
// BÁN TẠI QUẦY — CÀI ĐẶT IN PHIẾU (lát 1c, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 23).
//
// Khổ giấy và "tự in sau khi thanh toán" nhớ theo MÁY (không theo tài khoản): máy quầy có máy in nhiệt K80,
// máy văn phòng in A5 — cùng một tài khoản ngồi máy nào dùng khổ của máy đó.
// Phần thuần: `storage` truyền vào để kiểm thử bằng node:test.
// ============================================================

import { vietQrSafeContent } from "./vietqr";

export type PosPaper = "K80" | "K58" | "A5";

/**
 * Bề ngang vùng in của từng khổ. K80 / K58 là giấy cuộn rộng 80 / 58 mm; đầu in nhiệt phổ biến chỉ in được 72 / 48 mm
 * ở giữa (thông số chung của máy in nhiệt 80 mm / 58 mm — chưa thử trên máy in thật của khách).
 */
export const POS_PAPERS: readonly { key: PosPaper; label: string; hint: string; widthMm: number | null }[] = [
  { key: "K80", label: "K80", hint: "Giấy cuộn 80 mm (máy in nhiệt phổ biến nhất)", widthMm: 72 },
  { key: "K58", label: "K58", hint: "Giấy cuộn 58 mm", widthMm: 48 },
  { key: "A5", label: "A5", hint: "Máy in văn phòng, giấy A5", widthMm: null },
];

export interface PosPrintPrefs {
  paper: PosPaper;
  /** Thanh toán xong tự mở hộp in. Mặc định TẮT: quầy chưa có máy in thì không bị hộp in chặn mỗi hóa đơn. */
  autoPrint: boolean;
}

const KEY = "hubsell-pos-print";
const DEFAULT_PREFS: PosPrintPrefs = { paper: "K80", autoPrint: false };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadPosPrintPrefs(storage: StorageLike | null): PosPrintPrefs {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw) as { paper?: unknown; autoPrint?: unknown };
    const paper = POS_PAPERS.some((x) => x.key === p.paper) ? (p.paper as PosPaper) : DEFAULT_PREFS.paper;
    return { paper, autoPrint: p.autoPrint === true };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePosPrintPrefs(storage: StorageLike | null, prefs: PosPrintPrefs): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ paper: prefs.paper, autoPrint: prefs.autoPrint }));
  } catch {
    // không nhớ được thì thôi — lần sau về mặc định K80, không tự in
  }
}

/** Nội dung chuyển khoản của mã QR "trả nợ" in trên phiếu bán nợ: gắn mã hóa đơn để chủ shop dò sao kê. */
export function debtTransferContent(saleCode: string): string {
  return vietQrSafeContent(`TRA NO ${saleCode.replace(/[^A-Za-z0-9]/g, "")}`);
}

/** Nội dung chuyển khoản của một lần THU NỢ (chưa có mã chứng từ lúc hiện mã QR nên dùng khóa chống bấm đúp). */
export function collectTransferContent(clientRef: string): string {
  return vietQrSafeContent(`TN${clientRef.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase()}`);
}
