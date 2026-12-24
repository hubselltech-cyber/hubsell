import type { ChannelName, ReturnStatus, ShippingStatus } from "../types/api";

/** Nhãn + màu (class NativeWind) cho trạng thái giao hàng. */
export const SHIPPING_STATUS: Record<
  ShippingStatus,
  { label: string; bg: string; text: string }
> = {
  PENDING: {
    label: "Chờ xử lý",
    bg: "bg-amber-100 dark:bg-amber-500/15",
    text: "text-amber-700 dark:text-amber-300",
  },
  PROCESSED: {
    label: "Đã xử lý",
    bg: "bg-sky-100 dark:bg-sky-500/15",
    text: "text-sky-700 dark:text-sky-300",
  },
  SHIPPING: {
    label: "Đang giao",
    bg: "bg-indigo-100 dark:bg-indigo-500/15",
    text: "text-indigo-700 dark:text-indigo-300",
  },
  DELIVERED: {
    label: "Đã giao",
    bg: "bg-emerald-100 dark:bg-emerald-500/15",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  CANCELLED: {
    label: "Đã hủy", // = STATUS_META web; hoàn/trả có nhãn riêng ở RETURN_STATUS
    bg: "bg-red-100 dark:bg-red-500/15",
    text: "text-red-600 dark:text-red-300",
  },
};

/**
 * Nhãn trạng thái của MỘT ĐƠN — dùng chung cho thẻ đơn ngoài danh sách và dòng Trạng
 * thái trong chi tiết đơn (12/11/2026: trước đó thẻ ghi "Chờ đóng gói" mà mở ra lại ghi
 * "Đã xử lý"). Đơn còn ở Đã xử lý thì đọc theo BƯỚC ĐÓNG GÓI (cùng chữ với nhãn phụ ở
 * cột Trạng thái web): Chưa in phiếu → Đang đóng gói → Đã đóng gói → Đã bàn giao (03/12/2026 anh Trung
 * đổi tên bước giữa từ "Chờ đóng gói" sang "Đang đóng gói", web + app cùng lúc). Đơn
 * đã đi giao / đã giao / hủy giữ nhãn vận chuyển — việc gói đã qua.
 */
export function orderStatusBadge(o: {
  shippingStatus: ShippingStatus;
  labelPrintedAt?: string | null;
  packingDoneAt?: string | null;
  handoverSheetId?: string | null;
}): { label: string; bg: string; text: string } {
  const ship = SHIPPING_STATUS[o.shippingStatus];
  if (o.shippingStatus !== "PROCESSED") return ship;
  if (o.packingDoneAt) {
    return {
      label: o.handoverSheetId ? "Đã bàn giao" : "Đã đóng gói",
      bg: "bg-emerald-100 dark:bg-emerald-500/15",
      text: "text-emerald-700 dark:text-emerald-300",
    };
  }
  if (o.labelPrintedAt) return { ...ship, label: "Đang đóng gói" };
  return {
    label: "Chưa in phiếu",
    bg: "bg-amber-100 dark:bg-amber-500/15",
    text: "text-amber-700 dark:text-amber-300",
  };
}

export const RETURN_STATUS: Record<
  ReturnStatus,
  { label: string; bg: string; text: string }
> = {
  NONE: {
    label: "Không hoàn",
    bg: "bg-slate-100 dark:bg-slate-800",
    text: "text-slate-500 dark:text-slate-400",
  },
  AWAITING: {
    label: "Chờ hàng về",
    bg: "bg-amber-100 dark:bg-amber-500/15",
    text: "text-amber-700 dark:text-amber-300",
  },
  // Câu chữ trạng thái hoàn THỐNG NHẤT 3 nơi (app, web /orders, web
  // /warehouse/returns) từ 26/10/2026 — trước mỗi nơi một kiểu, cùng một đơn
  // ba tên khác nhau.
  RECEIVED: {
    label: "Đã nhận · chờ nhập kho",
    bg: "bg-sky-100 dark:bg-sky-500/15",
    text: "text-sky-700 dark:text-sky-300",
  },
  RECEIVED_INTACT: {
    label: "Đã nhập kho",
    bg: "bg-emerald-100 dark:bg-emerald-500/15",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  DAMAGED: {
    label: "Hàng hỏng · chờ khiếu nại sàn",
    bg: "bg-red-100 dark:bg-red-500/15",
    text: "text-red-600 dark:text-red-300",
  },
  CLAIM_SETTLED: {
    label: "Đã được đền bù",
    bg: "bg-emerald-100 dark:bg-emerald-500/15",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  WRITTEN_OFF: {
    label: "Hao hụt / xóa sổ",
    bg: "bg-slate-200 dark:bg-slate-700",
    text: "text-slate-600 dark:text-slate-300",
  },
};

/** Khách giữ hàng, sàn chỉ trả lại tiền (toàn bộ / một phần) — không có kiện nào về kho. */
export const RETURN_REFUND_ONLY = {
  label: "Chỉ hoàn tiền",
  bg: "bg-rose-100 dark:bg-rose-500/15",
  text: "text-rose-700 dark:text-rose-300",
};

/**
 * Nhãn THÊM "Hoàn 1 phần" (18/12/2026): Shopee báo yêu cầu hoàn của đơn hoàn ÍT HƠN mức tối đa
 * (`is_refund_amount_adjusted`, máy chủ lưu ở Order.returnRefundAdjusted). Đứng CẠNH nhãn hoàn / trả
 * sẵn có, không thay nó; chỉ để người đọc phân biệt — số tiền vẫn theo sàn. null = không hiện.
 */
export const RETURN_REFUND_ADJUSTED = {
  label: "Hoàn 1 phần",
  bg: "bg-amber-100 dark:bg-amber-500/15",
  text: "text-amber-700 dark:text-amber-300",
};

export function refundAdjustedBadge(o: {
  returnRefundAdjusted?: boolean | null;
}): { label: string; bg: string; text: string } | null {
  return o.returnRefundAdjusted === true ? RETURN_REFUND_ADJUSTED : null;
}

/**
 * Nhãn hoàn / trả của một đơn (danh sách đơn, chi tiết đơn, màn quét). Kho đã cầm kiện hoặc đang
 * chờ kiện → nhãn tình trạng kho; còn lại mà sàn chốt khách giữ hàng → "Chỉ hoàn tiền" (15/12/2026).
 * null = đơn không hoàn.
 */
export function returnBadge(o: {
  returnStatus: ReturnStatus;
  returnSolution?: "RETURN_REFUND" | "REFUND_ONLY" | null;
}): { label: string; bg: string; text: string } | null {
  if (o.returnStatus !== "NONE") return RETURN_STATUS[o.returnStatus];
  return o.returnSolution === "REFUND_ONLY" ? RETURN_REFUND_ONLY : null;
}

/**
 * Nhãn đè lên "Chờ hàng về" khi sàn / hãng báo kiện ĐÃ VỀ shop mà kho chưa quét nhận
 * (26/11/2026, chữ anh Trung chọn). Không phải một ReturnStatus — tình trạng kho của đơn
 * vẫn là AWAITING; luật ở lib/return-shipping.ts.
 */
export const RETURN_SHIP_RETURNED = {
  label: "Ship báo đã hoàn",
  bg: "bg-emerald-100 dark:bg-emerald-500/15",
  text: "text-emerald-700 dark:text-emerald-300",
};

export const CHANNEL_LABEL: Record<ChannelName, string> = {
  SHOPEE: "Shopee",
  LAZADA: "Lazada",
  TIKTOK: "TikTok",
  // Gian quầy (Bán tại quầy) — cùng chữ với web từ 03/12/2026; trước đó app còn ghi "Offline".
  OFFLINE: "Cửa hàng",
};

/** Nhãn NGẮN của hãng vận chuyển — cho chip lọc chật chỗ trên mobile. */
export const CARRIER_SHORT: Record<string, string> = {
  // Nhóm HỎA TỐC mọi sàn (backend lọc theo tên hãng nguyên văn) — đứng đầu như web.
  EXPRESS: "⚡ Hỏa tốc",
  SPX: "SPX",
  GHTK: "GHTK",
  GHN: "GHN",
  JT: "J&T",
  VIETTEL_POST: "VTPost",
  NINJA_VAN: "Ninja",
  BEST: "BEST",
  // 24/12/2026 — bốn hãng tách khỏi "Hãng khác" (máy chủ: enum Carrier). App bản cũ chưa có nhãn thì hiện nguyên mã.
  VNPOST: "VNPost",
  AHAMOVE: "Ahamove",
  BE: "be",
  XANH_SM: "Xanh SM",
  KHAC: "Khác",
};

/** Nhãn hãng vận chuyển — CHÉP TAY từ frontend/src/lib/carrier-meta.ts. */
export const CARRIER_LABEL: Record<string, string> = {
  EXPRESS: "Hỏa tốc (mọi sàn)",
  SPX: "SPX Express",
  GHTK: "Giao Hàng Tiết Kiệm",
  GHN: "Giao Hàng Nhanh",
  JT: "J&T Express",
  VIETTEL_POST: "Viettel Post",
  NINJA_VAN: "Ninja Van",
  BEST: "BEST Express",
  VNPOST: "VNPost (Bưu điện Việt Nam)",
  AHAMOVE: "Ahamove",
  BE: "beDelivery",
  XANH_SM: "Xanh SM",
  KHAC: "Hãng khác / shop tự giao",
};
