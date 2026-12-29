/**
 * DTO CHÉP TAY từ backend — backend là package Express/Prisma riêng nên không
 * import chéo được (đúng convention permission-registry giữa backend/frontend).
 *
 * ⚠️ GIỮ ĐỒNG BỘ với:
 *   - backend/prisma/schema.prisma        (enum + trường Order)
 *   - backend/src/routes/auth.ts          (LoginResponse, /me)
 *   - backend/src/routes/orders.ts        (GET /, /lookup, POST /:id/return)
 *   - backend/src/routes/warehouse.ts     (POST /returns/:id/receive)
 *   - backend/src/routes/finance.ts       (realized-pnl summary, cash-flow)
 *   - backend/src/routes/operations.ts    (conversations: inbox/messages/send)
 *
 * Lưu ý: Prisma Decimal (totalAmount, price) serialize thành CHUỖI qua JSON —
 * luôn bọc Number() khi tính toán (xem lib/format.ts num()).
 */

export type ChannelName = "SHOPEE" | "LAZADA" | "TIKTOK" | "OFFLINE";

export type ShippingStatus =
  | "PENDING"
  | "PROCESSED"
  | "SHIPPING"
  | "DELIVERED"
  | "CANCELLED";

export type ReturnStatus =
  | "NONE"
  | "AWAITING"
  | "RECEIVED"
  | "RECEIVED_INTACT"
  | "DAMAGED"
  | "CLAIM_SETTLED"
  | "WRITTEN_OFF";

export type Role = "ADMIN" | "SALES" | "WAREHOUSE";

export interface AuthUser {
  id: string;
  email: string | null;
  username: string | null;
  /** Nhân viên "chủ/nhânviên" — null với chủ shop. */
  staffUsername: string | null;
  fullName: string;
  /** Dạng quốc tế ("+84912345678") — phiên cache cũ có thể chưa có trường này. */
  phone?: string | null;
  /** Ảnh đại diện đặt trên web — data URL base64; chỉ có sau khi gọi /me. */
  avatar?: string | null;
  role: Role;
  /** Khóa LÁ phân quyền (vd "warehouse.returns") — rỗng với ADMIN (toàn quyền). */
  permissions: string[];
  isPlatformAdmin?: boolean;
  platformWorkspace?: boolean;
  /** false = tài khoản Google/Apple chưa từng đặt mật khẩu (chỉ có sau /me). */
  hasPassword?: boolean;
  /** Đã liên kết đăng nhập Google / Apple (chỉ có sau /me, bản 1.3.0). */
  linked?: { google: boolean; apple: boolean };
  /**
   * Cổng tính năng MÁY CHỦ quyết (login + /me). Video đóng hàng:
   *   packVideo      "open" = dùng được · "consent" = chủ shop chưa bấm đồng ý lần đầu · "locked" = chưa mở;
   *   packVideoCaps  quay đóng / quay khui / việc của chủ — nhân viên của chủ đã mở quay theo quyền có sẵn
   *                  (Đơn hàng → đóng; Đối soát đơn hoàn → khui; anh Trung chốt 24/11/2026).
   */
  features?: {
    packVideo?: "open" | "consent" | "locked";
    packVideoCaps?: { pack?: boolean; unbox?: boolean; manage?: boolean };
    /** Tài khoản Hubsell Packing (chỉ quay video, không nối gian) — app chuyển sang chế độ gọn (lib/packing.ts). */
    packingOnly?: boolean;
    /**
     * Quyền dùng từng sản phẩm của chủ shop (máy chủ services/entitlements.ts, 27/12/2026): active · expired · none.
     * Máy chủ bản cũ không trả. Dùng khi cần phân biệt "chưa có Hubsell" với "Hubsell hết hạn".
     */
    products?: { hubsell: "active" | "expired" | "none"; packing: "active" | "expired" | "none" };
    /** Tài khoản vừa mở Hubsell từ Hubsell Packing (lát 2): máy chủ đang gắn video cũ vào đơn. */
    videoRematch?: boolean;
    /** Địa chỉ API riêng của từng sản phẩm con, nếu máy chủ có (lát S8, lib/api-base.ts). Vắng = gọi chung địa chỉ. */
    apiBase?: { packing?: string };
  };
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

export interface MeResponse {
  user: AuthUser;
  hasChannels: boolean;
  /** Shop có gian SÀN nào chưa (gian quầy "Cửa hàng" không tính) — máy chủ cũ không trả. */
  hasMarketplaceChannel?: boolean;
  /**
   * Chủ shop này thuộc nhóm thấy màn CHỌN "Bán trên sàn" / "Bán tại cửa hàng" (đăng ký từ mốc 13:30 04/12/2026,
   * backend/src/lib/onboarding-choice.ts). Thiếu / false = giữ thẻ cũ "Liên kết gian hàng ngay".
   */
  onboardingChoice?: boolean;
}

/**
 * GET /api/subscription/me — chép phần app dùng: dòng gói ở Tài khoản + dải
 * nhắc gia hạn / thẻ khóa (cùng nguồn với PlanQuotaBanner web). Backend là hàng
 * rào thật (requirePlanUnlocked → 403 PLAN_LOCKED); app chỉ trình bày.
 */
export interface MyPlanResponse {
  /** Tài khoản điều hành nền tảng — không thuộc gói nào, ẩn mọi dải nhắc. */
  exempt: boolean;
  /** false = khách cũ chưa gán thuê bao → không giới hạn gì. */
  hasSubscription: boolean;
  /** `minOrdersPerMonth` khác null = gói tính theo số đơn đã chọn (Enterprise) — vượt không khóa. */
  plan: { id: string; code: string; name: string; minOrdersPerMonth?: number | null } | null;
  subscription: {
    status: "ACTIVE" | "EXPIRED" | "CANCELLED";
    isTrial: boolean;
    /** ISO — null = vô thời hạn. */
    currentPeriodEnd: string | null;
    daysLeft: number | null;
  } | null;
  orders: {
    limit: number | null;
    used: number;
    ratio: number | null;
    state: "ok" | "warn" | "over" | "locked";
    /** Hết ân hạn trần đơn sau mốc này — null khi chưa chạm 100%. */
    graceDeadline: string | null;
    /**
     * Kỳ đang đếm đơn [cycleStart, cycleEnd) của khách ĐÃ TRẢ TIỀN, tính từ giờ mua; null = đếm
     * theo tháng dương lịch (dùng thử). Máy chủ trước 29/11/2026 không trả hai trường này.
     */
    cycleStart?: string | null;
    cycleEnd?: string | null;
  };
  /**
   * Gói hết hạn: ân hạn `graceDays` ngày (lockDeadline) rồi khóa tầng nâng cao + ngừng đồng bộ.
   * 12/12/2026: 2 ngày; kỳ kết thúc trước 01/01/2027 còn 7. Máy chủ cũ không trả `graceDays`.
   */
  expiry: { expired: boolean; lockDeadline: string | null; locked: boolean; graceDays?: number };
  locked: boolean;
  lockedReason: "ORDERS" | "EXPIRED" | null;
}

export interface OrderItemDto {
  id: string;
  productName: string;
  channelSku: string | null;
  /**
   * Chữ hiển thị máy chủ tách sẵn (19/11/2026, backend lib/order-line-display.ts) — đọc qua
   * lib/order-lines.ts `lineText`, đừng tự cắt `productName`. Máy chủ cũ không trả.
   */
  baseName?: string;
  /** Tên phân loại ("Đen, M"); null = sản phẩm đơn / không tách được. */
  variantName?: string | null;
  /** Dòng hàng đặt trước — sàn đóng dấu trên dòng (TikTok; 18/12/2026). Máy chủ cũ không trả. */
  isPreOrder?: boolean;
  /** Mã người bán tự đặt; null khi `channelSku` là mã máy của sàn (không in ra). */
  sellerSku?: string | null;
  quantity: number;
  price: string | number;
  product: { imageUrl: string | null } | null;
  /** Backend gắn phẳng: ảnh SP kho gốc → fallback ảnh ChannelProduct — ƯU TIÊN đọc trường này. */
  imageUrl?: string | null;
}

export interface OrderDto {
  id: string;
  orderCode: string;
  customerName: string;
  customerPhone?: string | null;
  totalAmount: string | number;
  /** PAID | UNPAID | REFUNDED — backend trả sẵn trong danh sách (scalar Order). */
  paymentStatus?: string | null;
  carrier: string | null;
  /** Tên hãng NGUYÊN VĂN sàn trả — nguồn nhận diện đơn HỎA TỐC (lib/shipping). */
  shippingCarrierName?: string | null;
  trackingCode: string | null;
  returnTrackingCode: string | null;
  shippingStatus: ShippingStatus;
  returnStatus: ReturnStatus;
  /** Sàn chốt hàng về shop (RETURN_REFUND) hay khách giữ hàng, chỉ hoàn tiền (REFUND_ONLY). */
  returnSolution?: "RETURN_REFUND" | "REFUND_ONLY" | null;
  /** Shopee báo yêu cầu hoàn này hoàn ÍT HƠN mức tối đa (hoàn tiền một phần) — chỉ để gắn nhãn (18/12/2026). null = sàn chưa trả dấu. */
  returnRefundAdjusted?: boolean | null;
  /** Trạng thái yêu cầu hoàn nguyên văn sàn; "CANCELLED_AFTER_SHIP" = sàn hủy sau khi bàn giao, kiện quay đầu (29/10/2026) */
  platformReturnStatus?: string | null;
  returnNote?: string | null;
  itemCount: number;
  createdAt: string;
  /** KHÁCH XIN HỦY sau khi shop đã nhận đơn (23/10/2026) — còn null là không. */
  cancelRequestedAt?: string | null;
  /** Đơn có hàng đặt trước — sàn đóng dấu trên đơn (18/12/2026, lib/pre-order.ts). Máy chủ cũ không trả. */
  isPreOrder?: boolean;
  /** Đơn "Mẫu miễn phí" của TikTok — chỉ để gắn nhãn, số tiền vẫn theo sàn (18/12/2026). Máy chủ cũ không trả. */
  isSampleOrder?: boolean;
  /** Hạn sàn bắt shop gửi kiện đi; null = sàn chưa trả / đơn cũ chưa có. */
  shipByAt?: string | null;
  /** Số ngày chuẩn bị hàng sàn ghi trên đơn (chỉ Shopee). */
  prepDays?: number | null;
  cancelRequestReason?: string | null;
  cancelRequestDueAt?: string | null;
  /** Đã in phiếu trên Hubsell — còn null là chưa in. */
  labelPrintedAt?: string | null;
  /** Đã quét "Đã đóng gói" (bước nội bộ sau in, 01/11/2026) — còn null là chưa quét. */
  packingDoneAt?: string | null;
  /** Đã nằm trong một biên bản bàn giao cho ship. */
  handoverSheetId?: string | null;
  /** Lời nhắn người mua để lại lúc đặt (sàn trả; máy chủ trước 09/12/2026 không có). */
  buyerNote?: string | null;
  /** Ghi chú người bán gõ ở trang quản lý của sàn. */
  sellerNote?: string | null;
  channel: { channelName: ChannelName; shopName: string };
  items: OrderItemDto[];
}

export interface OrdersListResponse {
  items: OrderDto[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  counts: Record<string, number>;
}

/**
 * THÔNG TIN THANH TOÁN của một đơn theo số của sàn (backend
 * lib/order-payment-detail.ts) — không có giá vốn / lợi nhuận. Chỉ có khi gọi
 * lookup kèm detail=1.
 */
export interface OrderPaymentGroup {
  label: string;
  /** null = nhóm chỉ để tham chiếu, không cộng tổng. */
  total: number | null;
  /** Số CÓ DẤU: âm = sàn trừ, dương = shop được cộng. */
  lines: { label: string; amount: number }[];
}

export interface OrderPaymentDto {
  /** settled = đã quyết toán; estimated = sàn ước tính; none = sàn chưa báo phí. */
  status: "settled" | "estimated" | "none";
  productTotal: number;
  groups: OrderPaymentGroup[];
  payout: number | null;
}

export interface LookupResponse {
  order: OrderDto;
  payment?: OrderPaymentDto;
}

/**
 * BẢNG LÃI / LỖ CỦA MỘT ĐƠN — tab "Lãi lỗ đơn hàng" (10/12/2026). Máy chủ dựng sẵn từ đúng dòng
 * của đơn trên trang Lãi/Lỗ thực hiện (backend lib/order-pnl-statement.ts), app chỉ vẽ:
 *   orderValue + Σ sections.total = payout;  payout + cost.total = profit.
 * Số CÓ DẤU: âm = trừ vào tiền của shop, dương = shop được cộng.
 */
export type OrderPnlSectionKey = "discount" | "subsidy" | "fee" | "shipping" | "tax" | "refund" | "other";

export interface OrderPnlSection {
  key: OrderPnlSectionKey;
  label: string;
  total: number;
  /** Rỗng = sàn chỉ cho tổng của nhóm. Có dòng thì Σ dòng = total. */
  lines: { label: string; amount: number }[];
  note?: string;
}

export interface OrderPnlCostLine {
  name: string;
  variation: string;
  sku: string;
  quantity: number;
  unitCost: number;
  amount: number;
  /** Có giá bán mà chưa có giá vốn — đang tính 0 đ. */
  missing: boolean;
}

export interface OrderPnlDto {
  orderId: string;
  orderCode: string;
  channelName: ChannelName;
  /** settled = đã đối soát; estimated = sàn ước tính; provisional = sàn chưa báo phí. */
  status: "settled" | "estimated" | "provisional";
  cancelled: boolean;
  returnType: "REFUND_ONLY" | "PARTIAL_REFUND" | "PARTIAL_RETURN" | "FULL_RETURN" | null;
  /** Đơn "Mẫu miễn phí" của TikTok — chỉ để gắn nhãn (18/12/2026). Máy chủ cũ không trả. */
  isSampleOrder?: boolean;
  /** Shopee báo hoàn ít hơn mức tối đa (hoàn tiền một phần) — chỉ để đổi nhãn. Máy chủ cũ không trả. */
  returnRefundAdjusted?: boolean | null;
  orderValue: number;
  sections: OrderPnlSection[];
  payout: number;
  cost: { total: number; recovered: number; lines: OrderPnlCostLine[]; missing: boolean };
  profit: number;
}

/** Body lỗi 409 của GET /api/orders/lookup khi mã khớp nhiều đơn. */
export interface LookupAmbiguousBody {
  error: string;
  candidates: { orderCode: string; trackingCode: string | null }[];
}

/**
 * Body lỗi 404 của GET /api/orders/lookup khi không ra đơn (29/12/2026). `pending: true` = máy chủ đang nhờ hỏi lại
 * sàn ở nền, chờ `retryAfterMs` rồi gọi lại kèm recheck=1. Máy chủ bản cũ chỉ trả `error`.
 */
export interface LookupPendingBody {
  error: string;
  pending?: boolean;
  retryAfterMs?: number;
}

export interface ReceiveReturnResponse {
  order: OrderDto;
  /** true = sàn CHƯA báo hoàn mà kho đã cầm kiện (hoàn "ngoài luồng"). */
  unannounced: boolean;
}

/** Một gian hàng trong GET /api/finance/cash-flow (vị trí thực của dòng tiền). */
export interface CashFlowRow {
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  /** Gian đã ngắt kết nối — hiển thị thêm 30 ngày rồi backend tự ẩn. */
  disconnected: boolean;
  /** Doanh thu đơn ĐÃ bàn giao vận chuyển, chưa quyết toán. */
  inTransit: number;
  /** Doanh thu đơn đã giao, sàn chưa quyết toán. */
  pendingSettle: number;
  /**
   * "Tiền đang giao" (nhãn web 23/10/2026): tiền sàn SẼ trả mà chưa trả — đơn đang giao
   * + đã giao chờ sàn cộng tiền, đã trừ phí. Shopee/TikTok = số sàn công bố (chưa sync → null,
   * hiện "—"); Lazada = cộng từ đơn (source ORDERS). Backend trả từ 09/10/2026.
   */
  pendingIncome: number | null;
  pendingIncomeSource: "PLATFORM" | "ORDERS" | null;
  /** Số dư Ví sàn THẬT từ API — null = sàn không có ví/chưa sync (hiện "—"). */
  walletBalance: number | null;
  /** Mốc đồng bộ số dư ví (ISO) — chỉ Shopee có. */
  walletSyncedAt: string | null;
  /** Tiền đã về ngân hàng 30 ngày gần nhất. */
  withdrawn30d: number;
  /** Tổng doanh thu DỰ KIẾN = đang giao + chờ đối soát + ví sàn. */
  totalExpected: number;
}

export interface CashFlowResponse {
  rows: CashFlowRow[];
}

/** Một dòng bóc tách trong thác nước 4 cột của GET /api/finance/analytics. */
export interface BreakdownItem {
  key: string;
  label: string;
  hint: string;
  amount: number;
  percent: number;
  count?: number;
  /**
   * Bóc chi tiết bên trong khoản (22/08, mới có ở costs.items): giá vốn +
   * Ads theo SÀN, chi phí nhập tay theo DANH MỤC; percent tính trên khoản
   * cha. Backend cũ chưa trả → optional, UI tự ẩn.
   */
  items?: { key: string; label: string; amount: number; percent: number }[];
}

/** Một ngày trong chuỗi trend 14 ngày của GET /api/analytics. */
export interface AnalyticsTrendPoint {
  date: string;
  label: string;
  revenue: number;
  /** Số đơn trong ngày — mọi trạng thái. */
  orders: number;
  /** Giá vốn + chi phí vận hành trong ngày — vắng với SALES. */
  cost?: number;
}

/**
 * GET /api/analytics (backend/src/routes/analytics.ts) — CÙNG nguồn số với
 * Tổng quan web (frontend/src/app/page.tsx: Doanh thu / Đơn hàng / Tổng chi
 * phí / Lợi nhuận dự kiến). KHÁC với /api/finance/analytics (Báo cáo dòng
 * tiền, AnalyticsResponse bên dưới). Chỉ chép các trường mobile dùng; đủ
 * trường xem frontend/src/lib/api.ts AnalyticsResponse.
 */
export interface OverviewAnalytics {
  /** Số đơn PHÁT SINH trong kỳ đang tính doanh thu (không gồm hủy & hoàn/trả). */
  activeOrderCount: number;
  /** Số MÓN bán ra trên cùng rổ activeOrderCount. */
  itemQuantity: number;
  totalRevenue: number;
  totalCost?: number;
  totalPlatformFee?: number;
  /** Riêng THUẾ SÀN (TNCN + VAT thu hộ) đã nằm trong totalPlatformFee. */
  totalPlatformTax?: number;
  /** Bóc tách totalPlatformFee theo đúng các dòng khấu trừ (Σ = totalPlatformFee). */
  platformFeeBreakdown?: {
    service: number;
    affiliate: number;
    tax: number;
    voucher: number;
    shippingDiff: number;
    adWallet: number;
    refund: number;
    other: number;
  };
  totalOperatingExpense?: number;
  /** Chi phí vận hành BIẾN ĐỔI ngoài quảng cáo (bao bì, phí hoàn…). */
  operatingVariableExpense?: number;
  /** Chi phí vận hành CỐ ĐỊNH ngoài quảng cáo (thuê kho, lương…). */
  operatingFixedExpense?: number;
  /**
   * Thất thu hàng mất/hỏng (backend 13/11/2026, ghi theo ngày kho báo hỏng từ 20/11): giá vốn
   * hàng hoàn kho đã báo hỏng. `damagedLossInCost` = phần đã nằm trong totalCost; phần còn lại
   * (damagedLoss − damagedLossInCost, âm được) đã nằm trong totalOperatingExpense.
   */
  damagedLoss?: number;
  damagedLossInCost?: number;
  /** Chi phí nhập tay theo danh mục — ADS = quảng cáo (gồm cả sàn tự đồng bộ). */
  expensesByCategory?: { category: string; amount: number }[];
  /**
   * Lợi nhuận ròng = LN gộp − phí sàn − chi phí vận hành − LN đơn thiếu vốn
   * + thu vận hành khác − thuế bổ sung dự phòng — CÙNG số với thẻ "Lợi nhuận
   * ròng tạm tính" (breakdown.profit.total) từ 26/10/2026.
   */
  netProfit?: number;
  /** Thu vận hành khác nhập tay — bậc CỘNG của thác nước (backend cũ không trả). */
  operatingIncome?: number;
  /** Thuế bổ sung dự phòng — bậc TRỪ cuối thác nước (backend cũ không trả). */
  additionalTax?: number;
  /** Đơn chưa có giá vốn — đang tính với giá vốn 0 đ (04/11/2026); excludedProfit backend luôn trả 0. */
  missingCost?: { orderCount: number; excludedProfit: number };
  /** 14 ngày liền trước tính đến cuối kỳ — xem "Hôm nay" vẫn có đường sóng. */
  trend: AnalyticsTrendPoint[];
  ordersByChannel: {
    channelId: string;
    channelName: ChannelName | string;
    shopName: string;
    count: number;
    revenue: number;
  }[];
  /** Tổng số đơn phát sinh trong kỳ (mọi trạng thái). */
  orderCount: number;
  /** Phễu vận hành: số đơn theo từng trạng thái trong kỳ. */
  pipeline: {
    PENDING: number;
    PROCESSED: number;
    SHIPPING: number;
    DELIVERED: number;
    CANCELLED: number;
    RETURNING: number;
  };
  /** Kỳ trước liền kề (cùng độ dài) để tính tăng/giảm. null khi không lọc ngày. */
  previous: { totalRevenue: number; orderCount: number; activeOrderCount: number } | null;
  /** Backend cắt trường tiền với SALES — mobile chỉ ADMIN xem trang này. */
  financialsHidden?: boolean;
}

/**
 * GET /api/finance/analytics — Báo cáo dòng tiền, chỉ chép phần app dùng
 * (thác nước 4 cột). Đẳng thức: Giá trị SP − Khấu trừ = Doanh thu; Doanh thu
 * − Chi phí + Thu khác − Thuế dự phòng = Lợi nhuận ròng.
 */
export interface AnalyticsResponse {
  breakdown: {
    gross: {
      total: number;
      orderCount: number;
      items: BreakdownItem[];
      totalDeduction: number;
    };
    revenue: { total: number; items: BreakdownItem[] };
    costs: { total: number; items: BreakdownItem[] };
    profit: {
      total: number;
      items: BreakdownItem[];
      /** Đơn chưa có giá vốn — đang tính với giá vốn 0 đ (excludedProfit luôn 0 từ 04/11/2026). Backend cũ có thể vắng. */
      missingCost?: { orderCount: number; excludedProfit: number };
    };
  };
}

/**
 * Trạng thái vận chuyển CHIỀU HOÀN của một đơn — backend tính sẵn từ số của sàn
 * (backend/src/lib/return-shipping.ts), không tốn lệnh gọi sàn.
 */
export type ReturnShippingState = "RETURNED" | "RETURNING" | "WAITING_BUYER" | "NO_SIGNAL";

export interface ReturnShippingDto {
  state: ReturnShippingState;
  /** Mốc kiện về tới shop — null khi chưa về hoặc nguồn không ghi giờ. */
  at: string | null;
  /** Ai nói kiện đã về: sàn (API hoàn), hãng vận chuyển (mốc hành trình backend đã lưu) hay kho quét nhận. */
  source: "platform" | "carrier" | "warehouse" | null;
  /** Kiện giao thất bại quay đầu (không phải khách trả hàng). */
  failedDelivery: boolean;
}

/**
 * Nhóm lọc theo Trạng thái vận chuyển — khớp ReturnShippingFilter ở backend (tham số `ship`).
 * FAILED_DELIVERY = kiện giao thất bại quay đầu, kho chưa nhận, chưa có mốc hãng trả kiện.
 * Hãng báo đã trả (backend lưu mốc lúc dòng được hỏi hãng) thì đơn sang RETURNED.
 */
export type ReturnShippingFilter =
  | "RETURNED"
  | "RETURNING"
  | "WAITING_BUYER"
  | "FAILED_DELIVERY"
  | "NO_SIGNAL";

/** Kết quả hỏi hãng vận chuyển của một kiện giao thất bại — POST /api/warehouse/returns/carrier-status. */
export type ReturnCarrierStatus =
  | {
      status: "ok";
      /** RETURNED = hãng báo đã trả kiện về shop; NO_SIGNAL = hành trình chưa có mốc hoàn. */
      state: "RETURNED" | "RETURNING" | "NO_SIGNAL";
      /** Mốc hãng trả kiện (chỉ khi RETURNED). */
      at: string | null;
      /** Mốc mới nhất của hành trình, nguyên văn hãng. */
      latest: { at: string | null; description: string } | null;
      fetchedAt: string | null;
    }
  | { status: "unsupported" }
  | { status: "error" };

/** Đơn hoàn trong danh sách kho — kèm số ngày chờ backend đã tính sẵn. */
export interface ReturnOrderDto extends OrderDto {
  daysWaiting: number | null;
  agingLevel: "unknown" | "ok" | "warning" | "overdue";
  /** Vắng khi backend bản cũ — dòng khi đó chỉ hiện tình trạng kho như trước. */
  returnShipping?: ReturnShippingDto;
}

/** GET /api/warehouse/returns — summary + danh sách phân trang. */
export interface ReturnsSummaryResponse {
  items: ReturnOrderDto[];
  total: number;
  page: number;
  pageCount: number;
  summary: {
    AWAITING: number;
    RECEIVED: number;
    RECEIVED_INTACT: number;
    DAMAGED: number;
    CLAIM_SETTLED: number;
    WRITTEN_OFF: number;
    /** Tổng nhóm "hàng đã về tay" — backend tính cùng định nghĩa với ?status=SCANNED. */
    SCANNED: number;
    /** Đơn AWAITING đã chờ 7–13 ngày. */
    warning: number;
    /** Đơn AWAITING đã chờ ≥14 ngày — cần đi đòi bưu cục. */
    overdue: number;
    unknown: number;
  };
  /**
   * Số đơn theo Trạng thái vận chuyển, đếm trong tình trạng kho đang lọc (`status`),
   * chưa áp chính bộ lọc `ship`. Vắng khi backend bản cũ.
   */
  shippingCounts?: Partial<Record<ReturnShippingFilter, number>>;
  totalCompensated: number;
}

// ============================================================
// Tin nhắn CSKH — chép tay từ backend/src/routes/operations.ts
// ============================================================

/** Một hội thoại trong inbox hợp nhất — id là chuỗi ghép "channelId:idSàn". */
export interface OpsConversationDto {
  id: string;
  channelId: string;
  /** Backend hiện chỉ trả SHOPEE/LAZADA — TikTok chưa có API chat. */
  channelName: "SHOPEE" | "LAZADA";
  shopName: string;
  customer: string;
  lastMessage: string;
  unread: number;
  /** epoch MILI-giây; null nếu sàn không trả. */
  lastAt: number | null;
  /** Shopee: user_id người mua — BẮT BUỘC khi gửi tin. Lazada: null. */
  buyerId: string | null;
  externalId: string;
  /**
   * Tin CUỐI là của shop? — nguồn bộ lọc Đã/Chưa trả lời. Lazada không trả
   * người gửi trong session list → null (chỉ hiện ở tab "Tất cả").
   */
  lastFromShop: boolean | null;
}

export interface OpsMessageDto {
  id: string;
  fromShop: boolean;
  text: string;
  at: number | null;
  itemId: string | null;
  /** url ảnh nếu là tin kiểu image — render bong bóng ảnh thay text. */
  imageUrl: string | null;
}

/** Gian bị lỗi (hết hạn token, sàn chưa mở quyền chat) — UI ghi chú riêng. */
export interface OpsChannelErrorDto {
  channelId: string;
  shopName: string;
  message: string;
}

// ============================================================

/**
 * PHIẾU NHẶT HÀNG — GET /api/orders/pick-summary (chép từ frontend/src/lib/api.ts
 * PickSummary). Trả ĐỦ mọi SKU của bộ lọc gửi lên, hỏa tốc xếp đầu. App luôn gửi
 * shippingStatus=PROCESSED&printed=yes = nhóm Đang đóng gói (05/11/2026).
 */
export interface PickSummaryRow {
  name: string;
  /** null = dòng đơn không có SKU (gom theo tên). Dòng theo sản phẩm: mã khi chỉ có đúng một SKU. */
  sku: string | null;
  qty: number;
  /** Phần số lượng thuộc đơn HỎA TỐC — kho nhặt TRƯỚC, hiện đỏ. */
  expressQty: number;
  imageUrl: string | null;
  /** Chỉ dòng theo sản phẩm: số SKU khác nhau. */
  skuCount?: number;
  /** Chữ hiển thị (19/11/2026) — đọc qua lib/order-lines.ts `goodsRowText`. */
  baseName?: string;
  variantName?: string | null;
  sellerSku?: string | null;
}

export interface PickSummaryResponse {
  totals: { orders: number; qty: number; expressQty: number; skuCount: number; productCount: number };
  bySku: PickSummaryRow[];
  byProduct: PickSummaryRow[];
}

// ───────── Quét đóng gói — POST /api/orders/packing/scan (chép từ frontend/src/lib/api.ts) ─────────

export type PackingScanResult = "PACKED" | "ALREADY_PACKED" | "REJECTED";
export type PackingRejectReason = "CANCELLED" | "NOT_CONFIRMED" | "DELIVERED" | "ON_HANDOVER_SHEET";
export type PackingWarning = "CANCEL_REQUESTED" | "NOT_PRINTED" | "ALREADY_SHIPPING";

/** Đơn rút gọn máy chủ trả về cho màn quét (không kèm dòng hàng). */
export interface PackingOrder {
  id: string;
  orderCode: string;
  customerName: string;
  shippingStatus: ShippingStatus;
  /** Nhãn hãng: tên nguyên văn sàn → nhãn enum → "Chưa rõ hãng". */
  carrierLabel: string;
  trackingCode: string | null;
  packingDoneAt: string | null;
  channel: { channelName: ChannelName; shopName: string };
}

export interface PackingScanResponse {
  result: PackingScanResult;
  reason: PackingRejectReason | null;
  /** Câu báo khi bị chặn — máy chủ soạn sẵn để web và app cùng chữ. */
  reasonText: string | null;
  warnings: PackingWarning[];
  warningTexts: string[];
  order: PackingOrder;
}

/**
 * GET /api/channels — màn lọc chỉ cần 4 trường đầu; màn Gian hàng (28/10) đọc
 * thêm cờ trạng thái. Mọi trường thêm đều tùy chọn: backend cũ thiếu vẫn chạy.
 */
export interface ChannelListItem {
  id: string;
  channelName: ChannelName;
  shopName: string;
  /** ACTIVE | DISCONNECTED (chuỗi tự do phía backend). */
  status: string;
  externalShopId?: string | null;
  /** Đã nối API thật (OAuth) — gian giả lập/thủ công = false. */
  apiConnected?: boolean;
  /** Gian mới: worker đang kéo trọn 3 tháng đơn, xong backend hạ cờ. */
  historyBackfillPending?: boolean;
  /** Mã sàn trả khi gian mất ủy quyền (shop_no_linked, shop_access_expired…). */
  authLostReason?: string | null;
  /** Hạn ủy quyền phía sàn (Shopee) — ISO. */
  authExpireAt?: string | null;
  /** Hạn refresh token (TikTok: "Thời hạn cấp quyền"; Lazada: kỳ gói ISV). */
  refreshTokenExpireAt?: string | null;
  /** TikTok ủy quyền trước khi app có quyền sửa tồn → cần ủy quyền lại. */
  needsReauth?: boolean;
  lastSyncAt?: string | null;
  lastSyncError?: string | null;
  /** Lúc gian bị ngắt — TikTok hết hạn trước mốc này = "Hết hạn ủy quyền". */
  disconnectedAt?: string | null;
  /** Gói hết hạn → gian ngủ đông, worker thôi kéo. */
  hibernatedAt?: string | null;
  createdAt?: string;
}

// ───────────────────────── Giá vốn theo SKU (màn Giá vốn, 28/10) ─────────────────────────

/** Một dòng của GET /api/finance/sku-products — chép từ frontend/src/lib/api.ts SkuProduct. */
export interface SkuProduct {
  /** id dùng để cập nhật giá vốn (ChannelProduct id, hoặc Product id với hàng kho). */
  skuId: string;
  productId: string;
  sku: string;
  productName: string;
  /** Tên phân loại trên sàn (đủ tầng, "Hồng, 3-5kg") — null khi sàn không tách. */
  variantName: string | null;
  channelName: ChannelName;
  /** "" với hàng kho nội bộ. */
  channelId: string;
  shopName: string;
  imageUrl: string | null;
  sellingPrice: string;
  /** Giá vốn HIỆU LỰC trên gian này (Decimal → chuỗi). */
  costPrice: string;
  costSource: "shop" | "default" | "none";
  linked: boolean;
  status: "ACTIVE" | "DELISTED";
  /** Mã sản phẩm sàn (item_id / product_id). */
  itemId: string | null;
  modelId: string | null;
  externalId?: string | null;
}

/** Gian vừa nối, danh mục chưa kéo xong lần đầu (worker đang kéo nền). */
export interface CatalogPendingChannel {
  id: string;
  channelName: ChannelName;
  shopName: string;
}

export interface SkuProductsResponse {
  channel: string;
  total: number;
  /** SKU ĐANG BÁN chưa có giá vốn. */
  missingCostCount: number;
  catalogPending?: CatalogPendingChannel[];
  items: SkuProduct[];
}

/** Một SKU đã BÁN TRONG KỲ mà chưa có giá vốn (GET sku-products/missing-cost). */
export interface MissingCostSku {
  channelId: string;
  externalId: string | null;
  channelSku: string;
  productName: string;
  /** Số đơn trong kỳ chứa SKU này — đang tính với giá vốn 0 đ vì thiếu giá vốn. */
  orders: number;
  quantity: number;
}

export interface MissingCostSkuList {
  items: MissingCostSku[];
  skuCount: number;
  orderCount: number;
  /** Danh sách bị cắt ở trần 5.000 SKU. */
  truncated: boolean;
  ledgerPending: number;
}

export interface UpdateCostResult {
  skuId: string;
  productId: string;
  productName: string;
  costPrice: string;
  /** Dòng hàng đã bán còn giá vốn = 0 vừa được lấp (đơn cũ có giá rồi không đụng). */
  backfilledOrderLines: number;
}

// ───────────────────────── Trợ lý Hubsell (hỏi số liệu vận hành) ─────────────────────────

export interface AssistantAnswerRow {
  label: string;
  value: string;
  /** pos = xanh (lãi), neg = đỏ (lỗ/cảnh báo). */
  tone?: "pos" | "neg";
}

/** POST /api/assistant/ask — tầng luật trả số thật, cùng shape với web. */
export interface AssistantReply {
  /** answered = có số; clarify = hỏi lại bằng chip; miss = chưa hiểu (đã ghi
   *  log để bồi luật); analysis = câu phân tích chờ tầng AI gói cao. */
  outcome: "answered" | "clarify" | "miss" | "analysis";
  text: string;
  rows?: AssistantAnswerRow[];
  /** Deep-link tới trang WEB quản trị — mobile chưa có màn tương ứng nên ẩn. */
  link?: { href: string; label: string };
  chips?: { intent: string; label: string }[];
  suggestions?: string[];
  /** Biểu đồ cột mini (báo cáo tuần/tháng) — doanh thu theo ngày. */
  chart?: { caption: string; points: { label: string; value: number }[] };
}

// ───────────────────────── Tồn kho (tab Kho) ─────────────────────────

/** Một SKU kho trong GET /api/products — chỉ chép trường app dùng. */
export interface ProductDto {
  id: string;
  skuCode: string;
  productName: string;
  imageUrl: string | null;
  quantityInStock: number;
  /** Giá bán của SẢN PHẨM KHO (Decimal → chuỗi); 0 = chưa đặt. Không phải giá trên sàn. */
  sellingPrice?: string | number;
  holdQuantity: number;
  /** Số Hubsell đẩy lên mọi gian = max(0, tồn − giữ − tồn an toàn). */
  availableToSell: number;
  isLowStock: boolean;
  /**
   * Cách hiển thị tồn của shop (kho chuẩn quốc tế, 20/11/2026 — backend routes/products.ts):
   *   LEGACY  — "Tồn kho" = quantityInStock (đã trừ hàng của đơn đã chốt);
   *   ON_HAND — "Tồn kho" = onHand = hàng THỰC CÓ trong kho, gồm cả hàng đang giữ cho đơn chưa giao.
   * Máy chủ cũ không trả ba trường này → app đọc như LEGACY.
   */
  stockModel?: "LEGACY" | "ON_HAND";
  /** Hàng thực có trong kho = quantityInStock + giữ cho đơn đã chốt + hàng ở vị trí không bán. */
  onHand?: number;
  /** Đang giữ cho đơn (đã chốt chưa giao + chưa thanh toán). */
  heldQuantity?: number;
  /** Phân loại (màu / size) — null = sản phẩm đơn. */
  variantName?: string | null;
  /** Khóa gom cha–con: các phân loại cùng mẫu chung một khóa; null = đứng một mình. */
  groupKey?: string | null;
  /** Các gian đã nối với SKU này — rỗng = chưa nối gian nào (nối trên web). */
  channelLinks?: { shopName: string; channelName: string; stockSyncEnabled: boolean }[];
}

export interface ProductsListResponse {
  items: ProductDto[];
  /** ?view=grouped: số MẪU khớp bộ lọc (trang đếm theo mẫu); mặc định: số SKU. */
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Chỉ ?view=grouped: số SKU khớp bộ lọc. */
  skuTotal?: number;
  /** Số SKU đang bán mà tồn ≤ 0 của cả shop — số trên chip "Hết hàng". */
  outOfStockCount?: number;
  /** Chỉ khi đang lọc / tìm ở ?view=grouped: TỔNG phân loại của từng mẫu trên trang (khóa = groupKey). */
  groupTotals?: Record<string, number>;
}

/** GET /api/stock-locations — rỗng (enabled=false) khi shop chưa dùng vị trí. */
export interface StockLocationDto {
  id: string;
  /** Đường dẫn theo cây, vd "Kho 2 › Kệ A1". */
  path: string;
  sellable: boolean;
}

export interface StockLocationsResponse {
  items: StockLocationDto[];
  enabled: boolean;
}

/** POST /api/inventory/adjust — nhập / xuất theo SỐ LƯỢNG (không gõ đè tồn). */
export interface AdjustStockResponse {
  product: { id: string; quantityInStock: number };
}

/** POST /api/inventory/adjust-bulk — nhiều mã MỘT giao dịch, sinh một Phiếu kho (PN- / PX-). */
export interface AdjustStockBulkResponse {
  type: "IMPORT" | "EXPORT";
  count: number;
  totalQuantity: number;
  products: { productId: string; skuCode: string; quantityInStock: number }[];
  voucher: { id: string; code: string };
}

// ============================================================
// SẢN PHẨM KHO THEO MẪU — GET / PUT /api/products/:id/group (backend services/product-group-edit.ts).
// App dùng cho hộp sửa nhanh giá ở Kho › Tồn kho và màn Sửa sản phẩm (11/12/2026); chỉ chép trường app dùng.
// ============================================================

/** SKU sàn đã nối đang đặt giá vốn RIÊNG của gian (khác giá ở Tổng kho). */
export interface ProductOwnCostDto {
  shopName: string;
  channelName: string;
  /** Phân loại (hoặc mã SKU) của dòng trên sàn. */
  label: string;
  costPrice: number;
}

export interface ProductGroupVariantDto {
  id: string;
  skuCode: string;
  variantName: string | null;
  sellingPrice: number;
  /** Vắng khi người này không thấy tài chính (`costPriceHidden`). */
  costPrice?: number | null;
  quantityInStock: number;
  /** Số SKU sàn đang nối vào dòng này. */
  linkedChannels: number;
  /** Rỗng với người không thấy tài chính. */
  ownCosts?: ProductOwnCostDto[];
}

export interface ProductGroupDto {
  /** Dòng đã hỏi — id nào của mẫu cũng mở ra cùng một mẫu. */
  anchorId: string;
  productName: string;
  imageUrl: string | null;
  variants: ProductGroupVariantDto[];
  /** Người này không được biết lẫn sửa giá vốn. */
  costPriceHidden: boolean;
  /** Số phân loại thêm tối đa trong một lần lưu. */
  addMax: number;
}

/** Thân PUT — chỉ gửi dòng CÓ đổi và trường CÓ đổi; dòng không gửi thì máy chủ giữ nguyên. */
export interface ProductGroupSavePayload {
  productName: string;
  variants: { id: string; skuCode?: string; variantName?: string; sellingPrice?: number; costPrice?: number }[];
  added: { skuCode: string; variantName: string; sellingPrice: number; costPrice?: number; stock?: number }[];
  /** SKU sàn đã nối có giá riêng lệch giá kho: "follow" = theo giá mới, "keep" = giữ giá riêng (mặc định). */
  ownCost?: "follow" | "keep";
}

export interface ProductGroupSaveResult extends ProductGroupDto {
  backfilledOrderLines: number;
  followedSkus: number;
  keptOwnSkus: number;
}

/** POST /api/finance/cost-prices/gift-check — mã đang là quà tặng mà nhập giá này thì bao nhiêu đơn bị vượt doanh thu. */
export interface GiftCostCheck {
  giftOrders: number;
  exceedOrders: number;
}

// ============================================================
// TRỢ LÝ QUẢNG CÁO — GET /api/quang-cao/{shopee|lazada} (backend routes/ads.ts),
// chỉ chép phần màn Quảng cáo của app dùng.
// ============================================================
export type AdsPlatform = "shopee" | "lazada";

export type AdsVerdict =
  | "spike"
  | "pause_now"
  | "grace"
  | "review"
  | "healthy"
  | "insufficient_data";

export interface AdsCampaignDto {
  id: string;
  campaignId: string;
  name: string;
  /** ongoing | scheduled | paused | ended | closed | deleted */
  status: string;
  budget: number;
  roasTarget: number | null;
  spend: number;
  broadOrder: number;
  broadGmv: number;
  roasBroad: number | null;
  breakevenRoas: number | null;
  /** Lát 4 (18/10/2026): hòa vốn chưa tin được (tự kiểm lệch) — backend đã xóa breakevenRoas; đây là lý do. */
  breakevenProblem?: string | null;
  /** Lãi ước tính sau quảng cáo — null khi chưa đủ dữ liệu biên lãi. */
  estProfit: number | null;
  assistant: {
    /**
     * null = máy chủ KHÔNG đánh giá chiến dịch này: Trợ lý quảng cáo của gian đang tắt, hoặc
     * chiến dịch không chạy. 02/12/2026: kiểu cũ ghi thiếu null → gian tắt Trợ lý mà còn chiến
     * dịch đang chạy là thẻ chiến dịch hỏng lúc vẽ và cả app tự tắt.
     */
    verdict: AdsVerdict | null;
    reasons: string[];
    /** Dòng kết luận nên làm gì — máy chủ cũ chưa có trường này. */
    recommendation?: string | null;
    decision: string;
    /** Chủ shop đã quyết (Theo dõi / Bỏ qua / Đã xử lý) và cảnh báo chưa đổi loại. */
    decisionActive: boolean;
  };
  /** Khác null = chính Trợ lý Hubsell đã tạm dừng chiến dịch này. */
  hubsellPause: { at: string; reasons: string[] } | null;
  /** Khác null = Trợ lý đã hạ ngân sách ngày, còn giữ số gốc. */
  hubsellBudgetCut: { at: string; before: number; cut: number } | null;
}

export interface AdsOverviewResponse {
  channels: { id: string; shopName: string }[];
  selectedChannelId: string | null;
  wallet: { balance: number; syncedAt: string | null } | null;
  walletEmpty?: boolean;
  /**
   * Shopee: gian phải ủy quyền THÊM cho app Hubsell Ads mới có số quảng cáo.
   * required = false (hoặc null) → không cần, vd Lazada.
   */
  adsApp?: { required: boolean; status: "ACTIVE" | "NOT_LINKED" | "DISCONNECTED" } | null;
  adsSyncedAt?: string | null;
  assistant?: {
    config: { autoExecute: { mode: "off" | "dry_run" | "live" } };
    needsAction: number;
  };
  summary: {
    spend: number;
    broadGmv: number;
    broadOrder: number;
    /** Tổng lãi ước tính của các chiến dịch có đủ dữ liệu biên lãi. */
    estProfit: number;
    roasBroad: number | null;
    shopBreakevenRoas: number | null;
    /**
     * Tổng chi quảng cáo CẤP GIAN sàn báo cùng khoảng (bảng AdSpend) — gồm cả GMV Max cả gian và Chiến dịch Nhóm mà
     * bảng chiến dịch không có. `spend` chỉ là tổng các chiến dịch trong bảng (lib/ads-shop-spend.ts).
     */
    adSpendTotal?: number;
  } | null;
  campaigns: AdsCampaignDto[];
}

// ---------- GỢI Ý CHẠY ADS theo sản phẩm (Shopee) — chép từ frontend/src/lib/api.ts ----------

/** run_now = nên chạy ngay · test_small = thử nhỏ · not_yet = chưa nên · running = đang chạy ads. */
export type AdsRecommendTier = "run_now" | "test_small" | "not_yet" | "running";

export interface AdsRecommendGate {
  key: "margin" | "feasible" | "stock" | "allowed" | "social";
  ok: boolean;
  text: string;
  /** Trượt cổng thì làm gì trước. */
  todo?: string;
}

export interface AdsRecommendFactor {
  key: "headroom" | "cvr" | "demand" | "cpc" | "momentum" | "history";
  label: string;
  points: number;
  max: number;
  text: string;
}

export interface AdsRecommendProposal {
  /** Đẩy số = mức an toàn · Cân bằng = giữa · Giữ lãi = ROAS thị trường. */
  targets: { push: number; balanced: number; keep: number };
  recommended: "push" | "balanced" | "keep";
  dailyBudget: number;
  budgetNote: string;
  maxTestSpend7d: number;
}

export interface AdsRecommendationRow {
  itemId: string;
  productName: string;
  itemSku: string | null;
  imageUrl: string | null;
  price: number;
  tier: AdsRecommendTier;
  score: number;
  margin: number | null;
  breakevenRoas: number | null;
  /** Hòa vốn × hệ số an toàn — chạy từ mức này trở lên mới có lãi thật. */
  safeRoas: number | null;
  /** ROAS thị trường của sàn ÷ hòa vốn của SP. */
  headroom: number | null;
  organicCvr: number | null;
  daysOfCover: number | null;
  orders30d: number;
  revenue30d: number;
  units30d: number;
  stockAvailable: number | null;
  /** Một câu lý do cho dòng. */
  headline: string;
  gates: AdsRecommendGate[];
  factors: AdsRecommendFactor[];
  /** null = trượt cổng / đang chạy — không có gì để tạo. */
  proposal: AdsRecommendProposal | null;
  /** Lát tín hiệu sàn (null = gian chưa đồng bộ tín hiệu cho SP này). */
  market: {
    ratingStar: number | null;
    commentCount: number | null;
    tags: string[];
    roiLower: number | null;
    roiExact: number | null;
    roiUpper: number | null;
    kwSearchVolume: number | null;
  } | null;
}

/** GET /api/quang-cao/shopee/recommendations?channelId= */
export interface AdsRecommendationsResponse {
  rows: AdsRecommendationRow[];
  counts: Record<AdsRecommendTier, number>;
  /** Lần đồng bộ tín hiệu sàn gần nhất; null = chưa từng. */
  signalsSyncedAt: string | null;
  /** Số SP đang bán bị loại chỉ vì thiếu giá vốn. */
  missingCostCount?: number;
  safeRoasFactor: number;
}


// ============================================================
// TRỢ LÝ QUẢNG CÁO TIKTOK (GMV Max) — GET /api/quang-cao/tiktok (backend
// routes/ads-tiktok.ts). Chép đúng kiểu ở frontend/src/lib/api.ts (mục TikTok)
// — KHÔNG gộp vào AdsPlatform/AdsCampaignDto: shape khác hẳn Shopee, và các
// lệnh pause / resume / decision không tồn tại cho TikTok (16/10/2026,
// docs/ADS-TIKTOK-TREN-MOBILE.md).
// ============================================================

export type TiktokAdsAutoMode = "off" | "dry_run" | "live";

export interface TiktokAdsAutoStatus {
  mode: TiktokAdsAutoMode;
  lastRunOn: string | null;
  lastRunMode?: "dry_run" | "live" | null;
  lastRunSummary: string | null;
  lastRunExclude: number;
  lastRunSkipped: string | null;
  lastRunError: string | null;
}

export interface TiktokAdsBreakeven {
  roi: number | null;
  margin: number | null;
  negativeMargin: boolean;
  /** campaign = biên lãi riêng SKU của chiến dịch; shop = mượn biên lãi toàn gian. */
  source: "campaign" | "shop" | "product" | null;
  orders: number;
  cancelledOrders: number;
  pendingOrders: number;
  /** % doanh thu tính được (có giá vốn + nối đúng sản phẩm bằng id — 28/10/2026). */
  costCoveragePct: number | null;
  /** Doanh thu đã chốt của dòng đơn chưa nối được sản phẩm bằng id (28/10/2026). */
  unlinkedRevenue?: number;
}

export type TiktokAdsAdviceKind =
  | "paused"
  | "no_spend"
  | "learning"
  | "no_delivery"
  | "no_orders"
  | "no_breakeven"
  | "losing"
  | "target_below"
  | "budget_capped"
  | "target_binding"
  | "target_watching"
  | "target_hold"
  | "healthy";

export interface TiktokAdsCampaignAdvice {
  kind: TiktokAdsAdviceKind;
  label: string;
  points?: string[];
  conclusion?: string;
  text: string;
  tone: "warn" | "info" | "ok" | "muted";
  budgetUsedPct: number | null;
  keepPer100: number | null;
  /** Việc nên làm phải sửa trong Seller Center (API không sửa được chiến dịch). */
  editInSellerCenter: boolean;
  nextTarget?: number | null;
  keepAtNextTarget?: number | null;
  safeTarget?: number | null;
  minKeepPer100?: number;
  watchHoursLeft?: number | null;
  nextBudget?: number | null;
}

export interface TiktokAdsCampaignRow {
  id: string;
  campaignId: string;
  name: string;
  /** ongoing = đang chạy; paused = tắt trên TikTok; ended = TikTok không còn liệt kê. */
  status: "ongoing" | "paused" | "ended" | string;
  /** true = LIVE GMV Max (quảng cáo phiên live): chỉ có số theo ngày, không soi video. Vắng = backend cũ. */
  live?: boolean;
  biddingMethod: string;
  roasTarget: number | null;
  budget: number;
  spend: number;
  orders: number;
  gmv: number;
  roi: number | null;
  costPerOrder: number | null;
  belowTarget: boolean;
  breakeven: TiktokAdsBreakeven | null;
  auto: TiktokAdsAutoStatus | null;
  advice?: TiktokAdsCampaignAdvice | null;
  estProfit?: number | null;
}

export interface TiktokAdsDashboard {
  configured: boolean;
  channels: {
    id: string;
    shopName: string;
    /** null = gian chưa nối tài khoản quảng cáo. */
    ads: {
      status: "ACTIVE" | "NO_ACCESS" | "REVOKED";
      advertiserName: string;
      problem: string | null;
    } | null;
  }[];
  selectedChannelId: string | null;
  from: string;
  to: string;
  dataFrom: string | null;
  breakeven: TiktokAdsBreakeven | null;
  link: {
    linked: boolean;
    status: string;
    advertiserName: string | null;
    lastSyncedAt: string | null;
    lastSyncError: string | null;
  } | null;
  summary: {
    spend: number;
    orders: number;
    gmv: number;
    roi: number | null;
    costPerOrder: number | null;
    liveCampaigns: number;
    belowTargetCount: number;
    estProfit?: number | null;
  } | null;
  campaigns: TiktokAdsCampaignRow[];
  adsRefreshing: boolean;
  adsSyncedAt: string | null;
  minKeepPer100?: number;
}

// ---- Tab GỢI Ý TikTok (17/10/2026): sản phẩm CHƯA chạy quảng cáo nên chạy / chạy thử — chép từ
// frontend/src/lib/api.ts TiktokProductRunAdvice / TiktokProductBreakevenRow (backend product-run-advice.ts).
// TikTok không có API tạo chiến dịch → app chỉ nêu ROI mục tiêu + ngân sách rồi dẫn sang Seller Center.

export interface TiktokProductRunAdvice {
  tier: "run" | "test" | "not_yet";
  label: string;
  tone: "warn" | "info" | "ok";
  /** Dữ kiện nền: biên lãi, hòa vốn, ROI mục tiêu đề xuất. */
  points: string[];
  /** Căn cứ: từng điều kiện đạt hay không, kèm số thật. Vắng = backend cũ. */
  checks?: {
    key: "feasible" | "pace" | "stock";
    title: string;
    status: "pass" | "caution" | "block" | "unknown";
    text: string;
  }[];
  conclusion: string;
  text: string;
  /** ROI mục tiêu khởi điểm = max(sàn giữ lãi, ROI gian quy về biên × 0,9). */
  suggestedRoi: number;
  /** Sàn giữ lãi — không đặt ROI mục tiêu dưới mức này. */
  floorRoi?: number;
  /** Ngân sách ngày đề xuất (2 × GMV ÷ ROI, đã chặn trần); null khi Chưa nên. */
  budget?: { daily: number; byTiktok: number | null; note: string } | null;
}

export type TiktokProductBreakevenVerdict =
  | "ok"
  | "target_below"
  | "low_sample"
  | "loss"
  | "no_cost"
  | "no_settled";

export interface TiktokProductBreakevenRow {
  productId: string;
  name: string;
  imageUrl: string | null;
  skuCount: number;
  revenue: number;
  profitBeforeAds: number;
  missingCostRevenue: number;
  units7d: number;
  units30d: number;
  stock: number | null;
  breakeven: TiktokAdsBreakeven;
  campaigns: { id: string; name: string; status: string; roasTarget: number | null }[];
  verdict: TiktokProductBreakevenVerdict;
  reason: string;
  /** Chỉ có ở sản phẩm CHƯA chạy quảng cáo và hòa vốn đã tin được. */
  runAdvice?: TiktokProductRunAdvice | null;
}

export interface TiktokProductBreakevenData {
  channels: { id: string; shopName: string }[];
  selectedChannelId: string | null;
  windowDays: number;
  minOrders: number;
  minCoveragePct: number;
  shop: TiktokAdsBreakeven | null;
  products: TiktokProductBreakevenRow[];
}

export type TiktokAdsAutoVerdict =
  | "learning"
  | "protected"
  | "insufficient"
  | "exclude"
  | "grace"
  | "flag"
  | "healthy";

export interface TiktokAdsVideoRow {
  spuId: string;
  videoId: string;
  deliveryStatus: string;
  cost: number;
  orders: number;
  gmv: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cvr: number;
  roi: number | null;
  noOrder: boolean;
  excluded: boolean;
  /** Lệnh vừa gửi, TikTok chưa áp dụng xong (~20 phút). */
  pending: "REMOVE" | "ADD" | null;
  auto: { verdict: TiktokAdsAutoVerdict; reason: string; on: string; graduatedOn: string } | null;
}

export interface TiktokAdsVideoActionLog {
  id: string;
  action: "exclude_video" | "restore_video" | "config_change";
  mode: "dry_run" | "live";
  status: "SUCCESS" | "FAILED" | "PLANNED" | "SENDING";
  error: string | null;
  source: "manual" | "auto";
  videos: { videoId: string; note: string }[];
  grounds: string[];
  createdAt: string;
}

/**
 * Một trang lịch sử loại / khôi phục (route /videos/history, 24/10/2026 — chỉ đọc DB, không gọi
 * TikTok). `nextCursor` là chuỗi mờ truyền lại nguyên văn; null = hết sổ. `total` = cả sổ.
 */
export interface TiktokAdsVideoHistoryPage {
  items: TiktokAdsVideoActionLog[];
  nextCursor: string | null;
  total: number;
}

export interface TiktokAdsCampaignVideos {
  campaign: {
    id: string;
    campaignId: string;
    name: string;
    shopName: string;
    channelId: string;
    status: string;
    biddingMethod: string;
    roasTarget: number | null;
    spend: number;
    orders: number;
    gmv: number;
    auto: TiktokAdsAutoStatus | null;
    breakeven: TiktokAdsBreakeven | null;
    estProfit?: number | null;
    budget: number;
    advice: TiktokAdsCampaignAdvice;
  };
  from: string;
  to: string;
  products: { spuId: string; name: string; cost: number; orders: number; gmv: number }[];
  videos: TiktokAdsVideoRow[];
  actions: TiktokAdsVideoActionLog[];
  totals: {
    videoCount: number;
    spendingCount: number;
    excludedCount: number;
    videoSpend: number;
    noOrderCount: number;
    noOrderSpend: number;
  };
}

export interface TiktokVideoMeta {
  videoId: string;
  author: string;
  authorName: string;
  caption: string;
  thumbnailUrl: string;
}

// ───────────────────────── Chuông thông báo (cùng backend với web) ─────────────────────────

/** NHÓM cha (thẻ trên màn Cài đặt) — backend services/notification-categories.ts. */
export type NotificationGroupKey = "orders" | "finance" | "ads" | "stock" | "channels" | "system";

/** MỤC con khách bật/tắt — cùng tên với backend. */
export type NotificationCategoryKey =
  | "order_new"
  | "order_express"
  | "cancel_request"
  | "return"
  | "delivery_fail"
  | "weekly_report"
  | "finance_alert"
  | "invoice"
  | "tax_deadline"
  | "ads_advice"
  | "ads_auto"
  | "ads_wallet"
  | "ads_daily"
  | "ads_link"
  | "stockout"
  | "low_stock"
  | "channel_disconnected"
  | "sync_stalled"
  | "koc"
  | "plan"
  | "system_other";

export interface NotificationCategory {
  key: NotificationCategoryKey;
  label: string;
  hint: string;
  /** Không cho tắt (gói, hệ thống). */
  locked?: boolean;
}

export interface NotificationGroup {
  key: NotificationGroupKey;
  label: string;
  items: NotificationCategory[];
}

export interface AppNotification {
  id: string;
  /** Type kỹ thuật (return, cancel_request, ops-alert:stockout…). */
  type: string;
  /** Backend ≥ 23/10 trả sẵn; bản cũ thiếu → app tự xếp (lib/notification-category). */
  category: NotificationCategoryKey;
  title: string;
  body: string | null;
  /** Deep-link WEB — app đổi sang màn tương ứng ở lib/notification-links. */
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResponse {
  items: AppNotification[];
  unread: number;
  hasMore: boolean;
}

export interface NotificationPreferencesResponse {
  groups: NotificationGroup[];
  /** Khóa NHÓM (tắt cả nhóm) và/hoặc khóa MỤC đã tắt. */
  muted: string[];
}
