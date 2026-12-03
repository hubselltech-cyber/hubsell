/**
 * BÁN TẠI QUẦY trên app — LUẬT THUẦN của phần XEM (lát A, 03/12/2026,
 * docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 32). Không import React Native: chạy được bằng node:test.
 *
 * Lát A chỉ ĐỌC: tổng kết hôm nay, danh sách + chi tiết hóa đơn, gửi / in phiếu. Bán, hủy, trả hàng, ca, thu nợ
 * là các lát sau — khi làm thì gắn nút vào đúng ô của `PosCan`, không viết `role === "ADMIN"` trong màn.
 *
 * Chữ và thứ tự các dòng tiền chép từ phiếu thanh toán của web (frontend/src/components/pos/pos-receipt.tsx) và
 * dải Tổng kết hôm nay (frontend/src/components/pos/sales/pos-day-summary.tsx) — đổi bên đó thì đổi cả ở đây.
 */
import { groupVN } from "./format";
import type { PosCan, PosContext, PosDaySummary, PosSale, PosSaleHeader } from "../types/pos";

/** Ô tìm mã hóa đơn: máy chủ cắt ở 40 ký tự (routes/pos.ts). */
export const POS_CODE_MAX = 40;
export const POS_WALK_IN_CUSTOMER = "Khách lẻ";

/**
 * Việc người này được làm. Máy chủ từ 03/12/2026 trả sẵn `can`; app gặp máy chủ bản cũ hơn (chưa có ô đó) thì
 * suy từ `isOwner` theo đúng luật máy chủ cũ đang chạy — để bản app mới không trắng màn nếu tới tay khách trước.
 */
export function posCanFrom(ctx: Pick<PosContext, "isOwner" | "can">): PosCan {
  if (ctx.can) return ctx.can;
  const owner = ctx.isOwner;
  return {
    sell: true,
    editPrice: true,
    cancelOwnToday: true,
    cancelAny: owner,
    refundOwnToday: true,
    refundAny: owner,
    viewAllSales: owner,
    viewSummary: true,
    shift: true,
    collectDebt: true,
    settings: owner,
  };
}

/** Dòng chữ nói danh sách đang là của ai — đặt cạnh tiêu đề Tổng kết. */
export function posScopeLabel(can: Pick<PosCan, "viewAllSales">, cashierName: string | null): string {
  return can.viewAllSales ? "Cả quầy" : `Hóa đơn của ${cashierName?.trim() || "bạn"}`;
}

/** Gộp các trang đã tải thành một danh sách, bỏ hóa đơn trùng (hóa đơn mới chen vào giữa hai lượt tải). */
export function mergeSalePages(pages: readonly (readonly PosSaleHeader[])[]): PosSaleHeader[] {
  const seen = new Set<string>();
  const out: PosSaleHeader[] = [];
  for (const page of pages) {
    for (const s of page) {
      if (seen.has(s.orderId)) continue;
      seen.add(s.orderId);
      out.push(s);
    }
  }
  return out;
}

export type PosSaleBadge = { key: "cancelled" | "returned"; label: string; tone: "bad" | "warn" };

/** Nhãn tình trạng của một hóa đơn: đã hủy, khách trả một phần / trả hết. Hóa đơn bình thường không có nhãn. */
export function saleBadges(
  s: Pick<PosSaleHeader, "cancelledAt" | "returnedQuantity" | "totalQuantity">
): PosSaleBadge[] {
  const out: PosSaleBadge[] = [];
  if (s.cancelledAt) out.push({ key: "cancelled", label: "Đã hủy", tone: "bad" });
  if (s.returnedQuantity > 0) {
    out.push({
      key: "returned",
      label: s.returnedQuantity >= s.totalQuantity ? "Đã trả hết" : "Trả một phần",
      tone: "warn",
    });
  }
  return out;
}

export function saleCustomerLabel(s: Pick<PosSaleHeader, "customerName" | "customerPhone">): string {
  if (!s.customerName) return POS_WALK_IN_CUSTOMER;
  return [s.customerName, s.customerPhone].filter(Boolean).join(" · ");
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** "14:05" theo đồng hồ của máy (điện thoại của shop đặt giờ Việt Nam). Chuỗi hỏng → "". */
export function timeOfDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** "03/12/2026". */
export function dayOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** "03/12/2026 14:05" — đầu phiếu và hộp chi tiết. */
export function dayAndTime(iso: string): string {
  return [dayOf(iso), timeOfDay(iso)].filter(Boolean).join(" ");
}

/** Dòng trống của danh sách — nói đúng lý do trống. */
export function emptySalesText(opts: { code: string; today: boolean }): { title: string; hint: string | null } {
  if (opts.code) return { title: `Không có hóa đơn nào mang mã chứa “${opts.code}”.`, hint: null };
  if (opts.today) return { title: "Hôm nay chưa có hóa đơn nào.", hint: "Bấm “Tất cả” để xem các ngày trước." };
  return { title: "Chưa có hóa đơn nào.", hint: null };
}

export interface PosStat {
  key: "saleCount" | "revenue" | "cash" | "transfer" | "debt" | "cancelled";
  label: string;
  value: string;
  sub: string | null;
  tone: "normal" | "bad" | "muted";
}

/**
 * Sáu ô của dải TỔNG KẾT HÔM NAY, cùng thứ tự với web. "Thu tiền mặt" / "Thu chuyển khoản" là tiền THỰC vào
 * trong ngày (gồm thu nợ, đã trừ tiền trả lại khách); "Doanh thu" là giá trị hóa đơn còn hiệu lực.
 */
export function summaryStats(s: PosDaySummary): PosStat[] {
  const money = (n: number) => `${groupVN(n)} ₫`;
  return [
    { key: "saleCount", label: "Hóa đơn", value: groupVN(s.saleCount), sub: null, tone: "normal" },
    {
      key: "revenue",
      label: "Doanh thu",
      value: money(s.revenue),
      sub: s.returns.count > 0 ? `Khách trả hàng: −${money(s.returns.goodsValue)}` : null,
      tone: "normal",
    },
    {
      key: "cash",
      label: "Thu tiền mặt",
      value: money(s.cash),
      sub: s.collected > 0 ? "gồm cả tiền thu nợ" : null,
      tone: "normal",
    },
    { key: "transfer", label: "Thu chuyển khoản", value: money(s.transfer), sub: null, tone: "normal" },
    {
      key: "debt",
      label: "Khách ghi nợ",
      value: money(s.debt),
      sub: s.collected > 0 ? `Thu nợ cũ: ${money(s.collected)}` : null,
      tone: s.debt > 0 ? "bad" : "normal",
    },
    {
      key: "cancelled",
      label: "Đã hủy",
      value: s.cancelledCount > 0 ? `${groupVN(s.cancelledCount)} hóa đơn` : "0",
      sub: null,
      tone: s.cancelledCount > 0 ? "normal" : "muted",
    },
  ];
}

export interface PosMoneyRow {
  label: string;
  /** Đã định dạng, chưa có chữ "đ" (riêng dòng tổng có). */
  value: string;
  weight: "normal" | "bold" | "total";
}

/**
 * Các dòng tiền của MỘT hóa đơn, đúng thứ tự + điều kiện hiện của phiếu thanh toán trên web. Dùng chung cho hộp
 * chi tiết và phiếu gửi đi — hai chỗ không bao giờ lệch nhau.
 */
export function saleMoneyRows(sale: PosSale): PosMoneyRow[] {
  const rows: PosMoneyRow[] = [
    { label: `Tổng tiền hàng (${groupVN(sale.totalQuantity)} món)`, value: groupVN(sale.subtotal), weight: "normal" },
  ];
  if (sale.discount > 0) rows.push({ label: "Giảm giá", value: `−${groupVN(sale.discount)}`, weight: "normal" });
  rows.push({ label: "KHÁCH CẦN TRẢ", value: `${groupVN(sale.total)} đ`, weight: "total" });
  if (sale.cashTendered > 0) rows.push({ label: "Tiền mặt khách đưa", value: groupVN(sale.cashTendered), weight: "normal" });
  if (sale.transferAmount > 0) rows.push({ label: "Chuyển khoản", value: groupVN(sale.transferAmount), weight: "normal" });
  if (sale.changeDue > 0) rows.push({ label: "Tiền thừa trả khách", value: groupVN(sale.changeDue), weight: "normal" });
  if (sale.debtAmount > 0) {
    rows.push({ label: "Ghi nợ hóa đơn này", value: groupVN(sale.debtAmount), weight: "bold" });
    const live = !sale.cancelledAt;
    if (live && sale.debtRemaining !== null && sale.debtRemaining !== sale.debtAmount) {
      rows.push({ label: "Hóa đơn này còn nợ", value: groupVN(sale.debtRemaining), weight: "normal" });
    }
    if (live && sale.debtBalanceAfter !== null && sale.debtBalanceAfter !== sale.debtAmount) {
      rows.push({ label: "Tổng nợ sau hóa đơn", value: groupVN(sale.debtBalanceAfter), weight: "normal" });
    }
  }
  return rows;
}

/** Số hóa đơn điện tử đã phát hành cho hóa đơn quầy này, hoặc null. */
export function eInvoiceLabel(sale: Pick<PosSale, "eInvoice">): string | null {
  const e = sale.eInvoice;
  if (!e) return null;
  const no = [e.invoiceSeries, e.invoiceNo].filter(Boolean).join(" · ");
  return no ? `Đã xuất hóa đơn điện tử ${no}` : "Đã xuất hóa đơn điện tử";
}
