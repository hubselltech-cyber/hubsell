/**
 * BÁN TẠI QUẦY trên app — luật THUẦN của MÀN BÁN ngoài phần giỏ (lát B1, 03/12/2026,
 * docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 33): đọc lỗi máy chủ trả khi lập hóa đơn, câu báo của lượt quét mã,
 * nhãn giá / tồn của dòng chọn hàng. Không import React Native — kiểm bằng node:test.
 */
import { groupVN } from "./format";
import type { PackFlash } from "./pack-scan-feedback";
import type { PosPaymentView } from "./pos-cart";
import type {
  PosCancelRefund,
  PosCustomer,
  PosGroup,
  PosPriceChange,
  PosProduct,
  PosSale,
  PosShortLine,
} from "../types/pos";

// ───────── Lỗi khi lập hóa đơn ─────────

export interface PosGoneProduct {
  productId: string;
  name: string | null;
  skuCode: string | null;
}

export type SaleFailure =
  /** Giá niêm yết vừa đổi — hỏi người bán lấy giá mới hay giữ giá cũ. */
  | { kind: "PRICE_CHANGED"; changes: PosPriceChange[] }
  /** Sổ không đủ hàng — hỏi "Vẫn bán". */
  | { kind: "INSUFFICIENT_STOCK"; lines: PosShortLine[] }
  /** Món vừa bị xóa / ngừng bán — bỏ khỏi giỏ rồi báo. */
  | { kind: "PRODUCT_UNAVAILABLE"; products: PosGoneProduct[]; text: string }
  /** Khách đã chọn vừa bị xóa khỏi danh sách — gỡ khỏi hóa đơn rồi báo. */
  | { kind: "CUSTOMER_GONE"; text: string }
  /** Phiên đăng nhập hết hạn — lớp gọi API đã tự đưa về màn đăng nhập. */
  | { kind: "SIGNED_OUT" }
  /** Còn lại: một câu báo. Hóa đơn CHƯA chắc đã lập khi `unsure`. */
  | { kind: "MESSAGE"; text: string; unsure: boolean };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/**
 * Lỗi của POST /api/pos/sales → việc màn bán phải làm. `status` 0 / 408 = không tới được máy chủ: CHƯA RÕ hóa đơn
 * đã lưu chưa, nhưng bấm lại an toàn vì giỏ giữ nguyên khóa chống trùng.
 */
export function saleFailureOf(status: number, body: unknown, message: string): SaleFailure {
  const b = isRecord(body) ? body : {};
  const code = typeof b.code === "string" ? b.code : "";
  if (status === 401) return { kind: "SIGNED_OUT" };
  if (code === "PRICE_CHANGED" && Array.isArray(b.changes) && b.changes.length > 0) {
    return { kind: "PRICE_CHANGED", changes: b.changes as PosPriceChange[] };
  }
  if (code === "INSUFFICIENT_STOCK" && Array.isArray(b.lines) && b.lines.length > 0) {
    return { kind: "INSUFFICIENT_STOCK", lines: b.lines as PosShortLine[] };
  }
  if (code === "PRODUCT_UNAVAILABLE" && Array.isArray(b.products) && b.products.length > 0) {
    const products = b.products as PosGoneProduct[];
    const names = products
      .map((g) => g.name ?? g.skuCode ?? "một món")
      .slice(0, 3)
      .join(", ");
    return {
      kind: "PRODUCT_UNAVAILABLE",
      products,
      text: `Đã bỏ khỏi giỏ ${groupVN(products.length)} món vừa bị xóa hoặc ngừng bán (${names}${
        products.length > 3 ? "…" : ""
      }). Hóa đơn CHƯA lập — kiểm lại tổng tiền rồi thanh toán.`,
    };
  }
  if (code === "CUSTOMER_NOT_FOUND") {
    return {
      kind: "CUSTOMER_GONE",
      text: "Khách đã chọn không còn trong danh sách nên đã gỡ khỏi hóa đơn. Hóa đơn CHƯA lập — chọn lại khách rồi thanh toán.",
    };
  }
  if (status === 0 || status === 408) {
    return {
      kind: "MESSAGE",
      unsure: true,
      text: "Mất kết nối tới máy chủ — chưa rõ hóa đơn đã lưu hay chưa. Bấm Thanh toán lại: nếu đã lưu, hệ thống nhận ra và không lập trùng.",
    };
  }
  if (code === "BUSY" || status === 503) {
    return { kind: "MESSAGE", unsure: false, text: "Máy chủ đang bận. Hóa đơn CHƯA lập — bấm Thanh toán lại." };
  }
  return {
    kind: "MESSAGE",
    unsure: status >= 500,
    text: message.trim() || "Có lỗi khi lập hóa đơn. Bấm Thanh toán lại — hệ thống không lập trùng hóa đơn.",
  };
}

// ───────── Câu báo của một lượt quét / gõ mã ─────────

/** Màn báo phủ camera tắt nhanh hơn Quét đóng gói: người bán quét món kế tiếp ngay. Mức tự chọn. */
const ADDED_HOLD_MS = 700;
const FAILED_HOLD_MS = 1800;

const priceOf = (n: number) => `${groupVN(n)} ₫`;

/** Món vừa vào giỏ. `quantity` = số lượng của dòng sau khi thêm. */
export function flashOfAdded(product: PosProduct, quantity: number): PackFlash {
  // Màn báo và dải đáy chỉ có MỘT dòng: phân loại đứng trước để tên mẫu dài bị cắt vẫn biết vừa quét món nào.
  const variant = product.variantName?.trim();
  const title = variant ? `${variant} — ${product.productName}` : product.productName;
  return {
    kind: "ok",
    title: quantity > 1 ? `× ${groupVN(quantity)}` : "Đã thêm",
    code: priceOf(product.price),
    meta: title,
    detail: product.available < quantity ? `Sổ chỉ còn ${groupVN(product.available)}` : null,
    sound: "success",
    haptic: "success",
    holdMs: ADDED_HOLD_MS,
    counter: null,
    short: `${title} × ${groupVN(quantity)}`,
  };
}

/** Mã không thêm được món nào. */
export function flashOfScanIssue(code: string, issue: "NOT_FOUND" | "INACTIVE" | "FULL" | "NETWORK" | "ERROR", message = ""): PackFlash {
  const text: Record<typeof issue, { title: string; detail: string; short: string }> = {
    NOT_FOUND: {
      title: "Không thấy mã",
      detail: "Mã này chưa gắn với sản phẩm nào trong Tổng kho",
      short: "không thấy sản phẩm",
    },
    INACTIVE: { title: "Đang tắt bán", detail: "Sản phẩm này đang tắt bán ở Tổng kho", short: "đang tắt bán" },
    FULL: { title: "Giỏ đã đầy", detail: "Một hóa đơn tối đa 200 dòng — thanh toán rồi lập hóa đơn mới", short: "giỏ đã đầy" },
    NETWORK: { title: "Mất kết nối", detail: "Chưa thêm món này — quét lại", short: "mất kết nối, quét lại" },
    ERROR: { title: "Chưa thêm được", detail: message || "Có lỗi xảy ra — quét lại", short: "chưa thêm được" },
  };
  const t = text[issue];
  return {
    kind: "failed",
    title: t.title,
    code,
    meta: null,
    detail: t.detail,
    sound: "error",
    haptic: "error",
    holdMs: FAILED_HOLD_MS,
    counter: null,
    short: `${code} — ${t.short}`,
  };
}

// ───────── Nhãn của dòng chọn hàng ─────────

/** "219.000 ₫" hoặc "149.000 – 219.000 ₫" khi các phân loại khác giá. */
export function groupPriceLabel(g: Pick<PosGroup, "minPrice" | "maxPrice">): string {
  return g.minPrice === g.maxPrice ? priceOf(g.minPrice) : `${groupVN(g.minPrice)} – ${groupVN(g.maxPrice)} ₫`;
}

/** Số "sổ còn" của một món / một mẫu. Hết hoặc âm thì đổi giọng — vẫn bán được, máy chủ hỏi lại lúc thanh toán. */
export function stockLabel(available: number): { text: string; low: boolean } {
  if (available <= 0) return { text: available < 0 ? `Sổ âm ${groupVN(-available)}` : "Hết hàng", low: true };
  return { text: `Còn ${groupVN(available)}`, low: false };
}

/** "3 phân loại" — chỉ hiện khi mẫu có hơn một phân loại. */
export function variantCountLabel(g: Pick<PosGroup, "variantCount" | "product">): string | null {
  return g.product === null && g.variantCount > 1 ? `${groupVN(g.variantCount)} phân loại` : null;
}

/** Màn bán có bán được không, và nếu không thì nói gì (chủ shop / nhân viên nghe hai câu khác nhau). */
export function sellBlockOf(ctx: { hasProducts: boolean; isOwner: boolean }, canSell: boolean): string | null {
  if (!canSell) return "Tài khoản này chưa được phân quyền lập hóa đơn ở quầy.";
  if (!ctx.hasProducts) {
    return ctx.isOwner
      ? "Tổng kho chưa có sản phẩm nào đang bán. Thêm sản phẩm ở Tổng kho (bản web) rồi quay lại đây."
      : "Tổng kho chưa có sản phẩm nào đang bán. Nhờ chủ shop thêm sản phẩm ở Tổng kho.";
  }
  return null;
}

// ───────── Lát B2: khách + bán nợ, hủy hóa đơn ─────────

/** Chữ trên nút Thanh toán — nói thẳng số còn thiếu / số sẽ ghi nợ trước khi bấm (cùng lời với web). */
export function payLabelOf(pay: Pick<PosPaymentView, "issue" | "shortBy" | "debt" | "total">, submitting: boolean): string {
  if (submitting) return "Đang lập hóa đơn…";
  if (pay.issue === "SHORT") return `Còn thiếu ${groupVN(pay.shortBy)} ₫`;
  if (pay.issue === null && pay.debt > 0) return `Thanh toán · ghi nợ ${groupVN(pay.debt)} ₫`;
  return `Thanh toán · ${groupVN(pay.total)} ₫`;
}

/** "Đang nợ 200.000 ₫" — null khi khách không nợ. */
export function debtLabel(balance: number): string | null {
  return balance > 0 ? `Đang nợ ${groupVN(balance)} ₫` : null;
}

/** Một dòng tả khách trong danh sách chọn: số điện thoại + số đang nợ. */
export function customerSubLabel(c: Pick<PosCustomer, "phone" | "debtBalance">): string {
  return [c.phone, debtLabel(c.debtBalance)].filter(Boolean).join(" · ") || "Chưa có số điện thoại";
}

export type CustomerFailure =
  /** Số điện thoại đã có trong danh sách — mời chọn luôn khách đó. */
  | { kind: "PHONE_EXISTS"; existing: PosCustomer | null; text: string }
  | { kind: "MESSAGE"; text: string };

/** Lỗi của POST /api/pos/customers. */
export function customerFailureOf(status: number, body: unknown, message: string): CustomerFailure {
  const b = isRecord(body) ? body : {};
  if (b.code === "PHONE_EXISTS") {
    const c = isRecord(b.customer) && typeof b.customer.id === "string" ? (b.customer as unknown as PosCustomer) : null;
    return { kind: "PHONE_EXISTS", existing: c, text: "Số điện thoại này đã có trong danh sách khách." };
  }
  if (status === 0 || status === 408) return { kind: "MESSAGE", text: "Mất kết nối — chưa thêm được khách. Thử lại." };
  return { kind: "MESSAGE", text: message.trim() || "Chưa thêm được khách. Thử lại." };
}

/** Lý do hủy gợi sẵn — người bán bấm thay vì gõ. Mức tự chọn. */
export const CANCEL_REASON_HINTS: readonly string[] = ["Khách đổi ý", "Lập nhầm món", "Nhập sai tiền"];
export const CANCEL_REASON_MIN = 2;
export const CANCEL_REASON_MAX = 200;

/**
 * Câu báo sau khi hủy: hàng đã về kho, và tiền người bán phải TRẢ LẠI khách (tiền mặt / chuyển khoản), nợ đã xóa.
 * `refunded` null = hóa đơn đã được hủy từ trước (người khác bấm trước).
 */
export function cancelDoneText(refunded: PosCancelRefund | null): string {
  if (!refunded) return "Hóa đơn này đã được hủy từ trước.";
  const parts: string[] = [];
  if (refunded.cash > 0) parts.push(`trả lại khách ${groupVN(refunded.cash)} ₫ tiền mặt`);
  if (refunded.transfer > 0) parts.push(`chuyển khoản trả lại khách ${groupVN(refunded.transfer)} ₫`);
  if (refunded.debtCleared > 0) parts.push(`đã xóa ${groupVN(refunded.debtCleared)} ₫ khỏi nợ của khách`);
  const money = parts.length > 0 ? ` Việc cần làm: ${parts.join(" · ")}.` : "";
  return `Đã hủy hóa đơn — hàng đã cộng lại tồn kho.${money}`;
}

/**
 * HỆ QUẢ của việc hủy, nói TRƯỚC khi người bán bấm — cùng các dòng với hộp hủy của web: hàng về kho, tiền nào phải
 * trả lại khách theo đúng hình thức đã thu, nợ nào bị xóa.
 */
export function cancelEffects(
  sale: Pick<
    PosSale,
    "totalQuantity" | "cashAmount" | "transferAmount" | "paidAmount" | "debtCollected" | "debtRemaining" | "customerName"
  >
): string[] {
  const out = [`${groupVN(sale.totalQuantity)} món quay lại tồn kho.`];
  const collected = sale.debtCollected ?? 0;
  const remaining = sale.debtRemaining ?? 0;
  if (sale.cashAmount > 0) out.push(`Trả lại khách ${groupVN(sale.cashAmount)} ₫ tiền mặt.`);
  if (sale.transferAmount > 0) out.push(`Hoàn cho khách ${groupVN(sale.transferAmount)} ₫ đã chuyển khoản (shop tự chuyển lại).`);
  if (collected > 0) {
    out.push(`Trả lại khách thêm ${groupVN(collected)} ₫ tiền nợ khách đã trả cho hóa đơn này (theo đúng hình thức lúc thu).`);
  }
  if (remaining > 0) out.push(`Xóa ${groupVN(remaining)} ₫ khỏi sổ nợ của ${sale.customerName ?? "khách"}.`);
  if (sale.paidAmount === 0 && collected === 0 && remaining === 0) out.push("Không có tiền nào phải trả lại.");
  return out;
}

/** Lời nhắc khi hóa đơn quầy đã xuất hóa đơn điện tử: hủy ở quầy không tự điều chỉnh hóa đơn điện tử. */
export function cancelEInvoiceWarning(sale: Pick<PosSale, "eInvoice">): string | null {
  const inv = sale.eInvoice;
  if (!inv) return null;
  const number = [inv.invoiceSeries, inv.invoiceNo].filter(Boolean).join(" · số ");
  return `Hóa đơn này đã xuất hóa đơn điện tử${number ? ` (${number})` : ""}. Hủy ở đây KHÔNG tự hủy hay điều chỉnh hóa đơn điện tử — chủ shop lập hóa đơn điều chỉnh ở bản web: Hóa đơn & Thuế › Lịch sử.`;
}

/** Lỗi của POST /api/pos/sales/:id/cancel → một câu. */
export function cancelFailureText(status: number, message: string): string {
  if (status === 0 || status === 408) return "Mất kết nối — chưa rõ đã hủy hay chưa. Bấm Hủy lại: hóa đơn chỉ hủy một lần.";
  return message.trim() || "Chưa hủy được hóa đơn. Thử lại.";
}
