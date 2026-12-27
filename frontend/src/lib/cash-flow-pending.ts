// ============================================================
// CHÚ THÍCH Ô "TIỀN ĐANG GIAO" của bảng Phân bổ dòng tiền (27/12/2026) — phần thuần.
//
// Ô "Chưa thanh toán" của Shopee chỉ gồm đơn sàn đã cầm tiền người mua, nên đơn trả tiền khi nhận hàng
// còn trên đường không có trong đó. Khi máy chủ cộng thêm phần này (row.codInTransit khác null), ô hiện
// TỔNG, còn chú thích tách hai phần để chủ shop vẫn so được với Seller Center.
// ============================================================

import { formatNumber, formatVND } from "./format";

/** Các trường của dòng dòng-tiền mà chú thích cần (tập con của CashFlowRow). */
export interface PendingCellInput {
  pendingIncomeSource: "PLATFORM" | "ORDERS" | null;
  pendingIncomePlatform?: number | null;
  codInTransit?: number | null;
  codInTransitCount?: number | null;
}

/** Gian này có phần "đơn trả tiền khi nhận hàng đang giao" được cộng vào ô không (kể cả khi phần đó = 0). */
export function hasCodPart(row: PendingCellInput): boolean {
  return row.codInTransit != null && row.pendingIncomePlatform != null;
}

/** Ô này là TỔNG của hai phần (số sàn + phần COD khác 0) → con số có gạch chấm, trỏ vào hiện hộp tách hai phần. */
export function hasCodAmount(row: PendingCellInput): boolean {
  return hasCodPart(row) && (row.codInTransit ?? 0) > 0;
}

/**
 * Chữ hiện khi trỏ vào con số. `synced` = "cập nhật 14:05 14/08" hoặc rỗng.
 *   · Lazada (cộng từ đơn): câu cũ.
 *   · Có phần COD > 0: ba dòng — số Shopee báo, phần đơn trả tiền khi nhận hàng đang giao, mốc cập nhật.
 *   · Còn lại: chỉ mốc cập nhật (như trước).
 */
export function pendingCellTitle(row: PendingCellInput, synced: string): string | undefined {
  if (row.pendingIncomeSource === "ORDERS") {
    return "Lazada không có số này từ sàn — cộng từ đơn đã giao vận chuyển trong app";
  }
  if (hasCodAmount(row)) {
    return [
      `Shopee báo Chưa thanh toán: ${formatVND(row.pendingIncomePlatform ?? 0)}`,
      `+ ${formatNumber(row.codInTransitCount ?? 0)} đơn trả tiền khi nhận hàng đang giao: ${formatVND(row.codInTransit ?? 0)}`,
      synced,
    ]
      .filter(Boolean)
      .join("\n");
  }
  return synced || undefined;
}

/** Chú thích ở tiêu đề cột — thêm một câu về Shopee khi bảng có gian được cộng phần COD. */
export function pendingColumnTip(withCod: boolean): string {
  const base =
    "Tiền sàn sẽ trả nhưng chưa trả: đơn đang giao + đơn đã giao chờ sàn cộng tiền + đơn đang xử lý hoàn, đã trừ phí sàn.";
  const lazada = "Lazada không có số này nên cộng từ đơn trong app.";
  if (!withCod) return `${base} Shopee và TikTok đọc thẳng từ sàn; ${lazada}`;
  return `${base} Shopee và TikTok đọc thẳng từ sàn. Riêng Shopee cộng thêm đơn trả tiền khi nhận hàng đang giao, vì ô Chưa thanh toán của Shopee chỉ tính đơn khách đã trả tiền. ${lazada}`;
}
