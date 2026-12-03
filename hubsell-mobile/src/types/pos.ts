/**
 * BÁN TẠI QUẦY trên app (lát A, 03/12/2026) — hình dạng dữ liệu của /api/pos mà app ĐỌC.
 * Bản chép tay từ backend (convention chép tay giữa các package): services/pos-sale.ts (PosSaleView,
 * PosDaySummary), services/pos-return.ts (PosReturnView, PosReturnSummary), lib/pos-access.ts (PosCan),
 * lib/pos-settings.ts (PosStore). Ngày giờ về qua JSON là chuỗi ISO; tiền là số nguyên đồng.
 * Chỉ khai các ô app đang dùng — thêm ô nào thì chép thêm ô đó.
 */

/** Việc người đang đăng nhập được làm ở quầy — máy chủ quyết, app chỉ vẽ theo. */
export interface PosCan {
  sell: boolean;
  editPrice: boolean;
  cancelOwnToday: boolean;
  cancelAny: boolean;
  refundOwnToday: boolean;
  refundAny: boolean;
  viewAllSales: boolean;
  viewSummary: boolean;
  shift: boolean;
  collectDebt: boolean;
  settings: boolean;
}

/** Đầu phiếu thanh toán. */
export interface PosStore {
  name: string | null;
  address: string | null;
  phone: string | null;
}

export interface PosContext {
  channel: { id: string; shopName: string } | null;
  cashierName: string | null;
  isOwner: boolean;
  /** Máy chủ bản trước 03/12/2026 chưa trả ô này — đọc qua `posCanFrom` (lib/pos-sales.ts). */
  can?: PosCan;
  hasProducts: boolean;
  hasAnyChannel: boolean;
  store: PosStore;
}

/** Một hóa đơn trong DANH SÁCH. */
export interface PosSaleHeader {
  orderId: string;
  code: string;
  createdAt: string;
  cashierId: string | null;
  cashierName: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paidAmount: number;
  cashAmount: number;
  transferAmount: number;
  cashTendered: number;
  changeDue: number;
  lineCount: number;
  totalQuantity: number;
  note: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  returnedAmount: number;
  returnedQuantity: number;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  debtAmount: number;
}

export interface PosSaleLine {
  orderItemId: string;
  skuCode: string;
  name: string;
  variantName: string | null;
  quantity: number;
  returnedQuantity: number;
  price: number;
  amount: number;
}

/** Một hóa đơn kèm dòng hàng — bản CHI TIẾT. */
export interface PosSale extends PosSaleHeader {
  debtRemaining: number | null;
  debtCollected: number | null;
  debtBalanceAfter: number | null;
  paidNet: number | null;
  eInvoice: { invoiceNo: string | null; invoiceSeries: string | null; issuedAt: string | null } | null;
  lines: PosSaleLine[];
}

export interface PosReturn {
  id: string;
  code: string;
  createdAt: string;
  createdByName: string | null;
  reason: string;
  totalQuantity: number;
  goodsValue: number;
  debtReduced: number;
  refundCash: number;
  refundTransfer: number;
}

export interface PosSaleDetail {
  sale: PosSale;
  returns: PosReturn[];
}

export interface PosSalesPage {
  sales: PosSaleHeader[];
  nextCursor: string | null;
}

export interface PosDaySummary {
  from: string;
  saleCount: number;
  cancelledCount: number;
  revenue: number;
  cash: number;
  transfer: number;
  debt: number;
  collected: number;
  cancelled: {
    orderId: string;
    code: string;
    total: number;
    cancelReason: string | null;
    cancelledAt: string | null;
    cashierName: string | null;
  }[];
  returns: { count: number; goodsValue: number; refundCash: number; refundTransfer: number; debtReduced: number };
}
