// ============================================================
// XỬ LÝ ĐƠN HOÀN HÀNG LOẠT TRÊN APP (03/12/2026) — phần thuần, không chạm RN / mạng.
//
// Anh Trung: thẻ "Đã nhận · chờ nhập kho" → "thêm dấu tích ở đầu mỗi đơn hàng (cả tích chọn tất cả) kèm với
// thao tác ấn Nhập kho để đỡ phải vào máy tính"; thẻ "Hàng hỏng · chờ khiếu nại" → "cũng kèm dấu tích để chọn
// Nhập kho hoặc Báo hỏng mất hàng".
//
// Ô tích chỉ có ở HAI danh sách đó (mỗi danh sách một trạng thái duy nhất nên mọi đơn đang tích đều nhận cùng
// một việc). Việc của từng danh sách + chữ trên nút / hộp xác nhận / câu báo kết quả nằm hết ở đây để màn hình
// chỉ còn vẽ. Luật trạng thái khớp máy chủ: backend/src/lib/return-bulk.ts.
// docs/MOBILE-KHO-DON-HOAN-XU-LY-TREN-APP.md
// ============================================================

import { groupVN } from "./format";

/** Trần số đơn một lượt — khớp RETURN_BULK_MAX của máy chủ. */
export const RETURN_BULK_MAX = 100;

/** Hai danh sách có ô tích = hai tình trạng kho còn việc phải làm sau khi kiện đã về tay. */
export type ReturnBulkStatus = "RECEIVED" | "DAMAGED";

export type ReturnBulkActionKey =
  /** Đã nhận → Đã nhập kho (cộng tồn). */
  | "inbound"
  /** Đã nhận → Hàng hỏng · chờ khiếu nại (không cộng tồn, giá vốn vào Thất thu). */
  | "damaged"
  /** Hàng hỏng → Đã nhập kho: hàng hóa ra dùng được (cộng tồn, rút khỏi Thất thu). */
  | "reinbound"
  /** Hàng hỏng → chốt hỏng / mất, không được đền (không cộng tồn, Thất thu giữ nguyên). */
  | "writeOff";

export interface ReturnBulkAction {
  key: ReturnBulkActionKey;
  /** Chữ trên nút của thanh thao tác (số đơn do thanh tự nối). */
  label: string;
  /** primary = việc chính (xanh), danger = việc ghi nhận mất mát (đỏ). */
  tone: "primary" | "danger";
  icon: "archive-outline" | "bandage-outline" | "close-circle-outline";
  /** Tiêu đề hộp xác nhận. */
  title: (orders: number) => string;
  /** Hệ quả lên tồn kho + tài chính — nói bằng chữ thường, người bấm phải đọc được trước khi xác nhận. */
  effect: string;
  /** Có hỏi lý do (chọn một, không bắt buộc) hay không. */
  askReason: boolean;
}

/** Lý do báo hỏng — cùng bốn lựa chọn với web (returns-bulk-bar.tsx); nối vào ghi chú của đơn. */
export const DAMAGE_REASONS = ["Hỏng / vỡ", "Thiếu hàng", "Bị tráo hàng", "Mất, kiện không về"] as const;

const ACTIONS: Record<ReturnBulkActionKey, ReturnBulkAction> = {
  inbound: {
    key: "inbound",
    label: "Nhập kho",
    tone: "primary",
    icon: "archive-outline",
    title: (n) => `Nhập kho ${groupVN(n)} đơn`,
    effect: "Hàng nguyên vẹn, bán lại được: cộng lại tồn kho.",
    askReason: false,
  },
  damaged: {
    key: "damaged",
    label: "Báo hỏng / mất",
    tone: "danger",
    icon: "bandage-outline",
    title: (n) => `Báo hỏng / mất ${groupVN(n)} đơn`,
    effect: "Không cộng lại tồn kho. Giá vốn của hàng tính vào Thất thu hàng mất/hỏng. Đơn chuyển sang chờ khiếu nại sàn.",
    askReason: true,
  },
  reinbound: {
    key: "reinbound",
    label: "Nhập kho",
    tone: "primary",
    icon: "archive-outline",
    title: (n) => `Nhập kho ${groupVN(n)} đơn`,
    effect:
      "Các đơn này đang báo hỏng. Nhập kho nghĩa là hàng vẫn bán lại được: cộng lại tồn kho và rút khỏi Thất thu hàng mất/hỏng.",
    askReason: false,
  },
  writeOff: {
    key: "writeOff",
    label: "Chốt hỏng / mất",
    tone: "danger",
    icon: "close-circle-outline",
    title: (n) => `Chốt hỏng / mất ${groupVN(n)} đơn`,
    effect:
      "Sàn / hãng không đền: đơn rời danh sách chờ khiếu nại, không cộng tồn kho. Giá vốn vẫn nằm ở Thất thu hàng mất/hỏng như lúc báo hỏng. Đơn ĐƯỢC đền bù thì nhập số tiền trên web.",
    askReason: false,
  },
};

/** Việc của từng danh sách: [chính, phụ] — nút chính đứng bên phải thanh, sát ngón cái. */
export const RETURN_BULK_ACTIONS: Record<ReturnBulkStatus, readonly [ReturnBulkAction, ReturnBulkAction]> = {
  RECEIVED: [ACTIONS.inbound, ACTIONS.damaged],
  DAMAGED: [ACTIONS.reinbound, ACTIONS.writeOff],
};

/**
 * Danh sách đang xem có ô tích không? Chỉ khi lọc ĐÚNG một trong hai trạng thái còn việc (bấm thẻ số hoặc
 * chọn trong Bộ lọc). Danh sách trộn nhiều trạng thái ("Đã nhận hoàn" không lọc) không có ô tích: mỗi đơn
 * một việc khác nhau, một nút chung sẽ làm sai trên đơn người bấm không để ý.
 */
export function returnBulkStatusOf(tab: string, statusDetail: string): ReturnBulkStatus | null {
  if (tab !== "SCANNED") return null;
  return statusDetail === "RECEIVED" || statusDetail === "DAMAGED" ? statusDetail : null;
}

type Row = { id: string; returnStatus: string };

/** Các đơn tích được trong danh sách đang hiện: đúng trạng thái của danh sách (dòng cũ chưa tải lại thì loại). */
export function selectableIds(rows: readonly Row[], status: ReturnBulkStatus): string[] {
  return rows.filter((r) => r.returnStatus === status).map((r) => r.id);
}

export function toggleSelected(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Ô "Chọn tất cả": trống / gạch ngang (mới tích một phần) / tích đủ mọi đơn đang hiện. */
export function selectAllState(
  rows: readonly Row[],
  status: ReturnBulkStatus,
  selected: ReadonlySet<string>
): "none" | "some" | "all" {
  const ids = selectableIds(rows, status);
  const hit = ids.filter((id) => selected.has(id)).length;
  if (hit === 0) return "none";
  return hit === ids.length ? "all" : "some";
}

/** Bấm "Chọn tất cả": mọi đơn tích được của danh sách đang hiện, cắt ở trần một lượt. */
export function selectAllIds(rows: readonly Row[], status: ReturnBulkStatus): Set<string> {
  return new Set(selectableIds(rows, status).slice(0, RETURN_BULK_MAX));
}

/**
 * Sau mỗi lần danh sách đổi (tải lại, đơn rời trạng thái): chỉ giữ các đơn CÒN nằm trên màn và còn đúng trạng
 * thái — không bao giờ để thao tác chạy trên đơn đang khuất mắt.
 */
export function pruneSelection(
  selected: ReadonlySet<string>,
  rows: readonly Row[],
  status: ReturnBulkStatus | null
): Set<string> {
  if (!status) return new Set();
  const alive = new Set(selectableIds(rows, status));
  return new Set([...selected].filter((id) => alive.has(id)));
}

/** Số đơn + tổng số sản phẩm của các đơn đang tích (cho hộp xác nhận). */
export function selectionTotals(
  rows: readonly { id: string; items: readonly { quantity: number }[] }[],
  selected: ReadonlySet<string>
): { orders: number; units: number } {
  let orders = 0;
  let units = 0;
  for (const r of rows) {
    if (!selected.has(r.id)) continue;
    orders++;
    for (const it of r.items) units += Math.max(0, Math.trunc(Number(it.quantity) || 0));
  }
  return { orders, units };
}

/** Kết quả máy chủ trả cho một lượt (các đường hàng loạt trả chung mấy trường này). */
export interface ReturnBulkOutcome {
  processed: number;
  skipped: number;
  /** Chỉ lượt nhập kho: số sản phẩm THỰC cộng vào tồn (0 khi đơn đã được cộng từ lúc hủy). */
  restockedUnits?: number;
  /** Chỉ lượt nhập kho: đơn lỗi riêng lẻ, các đơn khác vẫn xong. */
  failed?: readonly { orderCode: string; error: string }[];
}

export interface ReturnBulkReport {
  /** ok = xong hết · info = không đơn nào còn xử lý được · warn = có đơn lỗi. */
  tone: "ok" | "info" | "warn";
  headline: string;
  details: string[];
}

const DONE_VERB: Record<ReturnBulkActionKey, string> = {
  inbound: "Đã nhập kho",
  reinbound: "Đã nhập kho",
  damaged: "Đã báo hỏng / mất",
  writeOff: "Đã chốt hỏng / mất",
};

/** Câu báo kết quả — nói ĐÚNG số máy chủ đã làm, kể cả phần bỏ qua và phần lỗi. */
export function returnBulkReport(
  action: ReturnBulkActionKey,
  r: ReturnBulkOutcome,
  /** Số sản phẩm của các đơn đã tích (hộp xác nhận vừa hiện) — để giải thích khi máy chủ cộng ÍT hơn. */
  expectedUnits?: number,
): ReturnBulkReport {
  const processed = Math.max(0, r.processed);
  const skipped = Math.max(0, r.skipped);
  const failed = r.failed ?? [];
  const details: string[] = [];
  if (skipped > 0) details.push(`Bỏ qua ${groupVN(skipped)} đơn đã được xử lý trước đó.`);
  if (failed.length > 0) {
    const codes = failed.slice(0, 5).map((f) => f.orderCode).join(", ");
    const more = failed.length > 5 ? ` và ${groupVN(failed.length - 5)} đơn khác` : "";
    details.push(`${groupVN(failed.length)} đơn lỗi, chưa xử lý được: ${codes}${more}. Thử lại hoặc làm trên web.`);
  }
  if (processed === 0) {
    return {
      tone: failed.length > 0 ? "warn" : "info",
      headline:
        failed.length > 0 ? "Chưa đơn nào xử lý được" : "Không đơn nào còn ở trạng thái xử lý được",
      details,
    };
  }
  let headline = `${DONE_VERB[action]} ${groupVN(processed)} đơn`;
  if (action === "inbound" || action === "reinbound") {
    const units = Math.max(0, r.restockedUnits ?? 0);
    headline +=
      units > 0
        ? ` · cộng ${groupVN(units)} sản phẩm vào tồn kho`
        : " · tồn kho không đổi (hàng đã được cộng lại từ lúc hủy đơn, hoặc sản phẩm chưa nối Tổng kho)";
    // Mọi đơn đều xử lý xong mà số cộng vẫn ít hơn số vừa xác nhận: nói lý do, kẻo kho tưởng máy cộng thiếu.
    if (units > 0 && skipped === 0 && failed.length === 0 && Number.isFinite(expectedUnits) && units < (expectedUnits as number)) {
      details.push(
        `Các đơn đã chọn có ${groupVN(expectedUnits as number)} sản phẩm; phần không cộng là hàng đã được cộng lại từ lúc hủy đơn, hoặc sản phẩm chưa nối Tổng kho.`,
      );
    }
  }
  return { tone: failed.length > 0 ? "warn" : "ok", headline, details };
}
