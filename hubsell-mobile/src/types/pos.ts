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
  /** Tài khoản nhận chuyển khoản của quầy; null = chủ shop chưa cài (màn bán không vẽ mã QR). */
  bank?: PosBank | null;
  store: PosStore;
}

/** Tài khoản nhận chuyển khoản của quầy (để vẽ mã VietQR). */
export interface PosBank {
  bankBin: string;
  bankAccountNumber: string;
  bankAccountName: string;
}

// ───────── Lát B1 (03/12/2026): LẬP HÓA ĐƠN trên app ─────────

/** Một món bán được ở quầy (một phân loại của Tổng kho). */
export interface PosProduct {
  id: string;
  skuCode: string;
  barcode: string | null;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  unitName: string | null;
  /** Giá bán niêm yết (đ). */
  price: number;
  /** Sổ còn bán được = tồn − phần đang giữ cho đơn sàn (có thể âm). */
  available: number;
}

/** Một MẪU hàng trong danh sách chọn (các phân loại gom lại). */
export interface PosGroup {
  key: string;
  name: string;
  imageUrl: string | null;
  variantCount: number;
  minPrice: number;
  maxPrice: number;
  available: number;
  /** Có khi mẫu chỉ một phân loại: bấm là vào giỏ ngay. */
  product: PosProduct | null;
}

export interface PosGroupsPage {
  groups: PosGroup[];
  nextOffset: number | null;
  capped: boolean;
}

/** Thân POST /api/pos/sales — khớp `parsePosSale` (backend/src/lib/pos-totals.ts). */
export interface PosSaleInput {
  /** Khóa chống trùng: gửi lại cùng khóa thì máy chủ trả hóa đơn đã lập, không lập cái thứ hai. */
  clientSaleId: string;
  lines: { productId: string; quantity: number; price: number; priceEdited: boolean }[];
  discount: number;
  /** Tiền mặt khách ĐƯA. */
  cash: number;
  transfer: number;
  expectedTotal: number;
  allowOversell: boolean;
  note: string | null;
  customerId: string | null;
  expectedDebt: number;
}

/** Máy chủ báo giá niêm yết vừa đổi (mã PRICE_CHANGED). */
export interface PosPriceChange {
  productId: string;
  skuCode: string;
  name: string;
  cartPrice: number;
  currentPrice: number;
}

/** Máy chủ báo sổ không đủ hàng (mã INSUFFICIENT_STOCK). */
export interface PosShortLine {
  productId: string;
  skuCode: string;
  name: string;
  quantity: number;
  available: number;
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
  /** null = người này hủy được; chuỗi = lý do KHÔNG hủy được (luật chỉ ở máy chủ). Máy chủ cũ không trả ô này. */
  cancelDenied?: string | null;
}

// ───────── Lát B2 (03/12/2026): khách + bán nợ, hủy hóa đơn ─────────

/** Một khách của shop (services/customer-debt.ts → CustomerView). */
export interface PosCustomer {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  /** Số khách đang nợ (đ). */
  debtBalance: number;
}

/** Tiền phải trả lại khách + nợ đã xóa khi hủy một hóa đơn. */
export interface PosCancelRefund {
  cash: number;
  transfer: number;
  debtCleared: number;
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
