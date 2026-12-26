/**
 * PERMISSION REGISTRY (bản phía giao diện) — cây phân quyền nhân viên.
 *
 * ⚠️ GIỮ ĐỒNG BỘ với nguồn sự thật phía máy chủ: backend/src/config/permission-registry.ts
 *    (hai package riêng nên không import chéo được — sửa key/lá bên đó thì sửa
 *    cả đây, lệch nhau là sidebar hiện mục mà API chặn hoặc ngược lại).
 *
 * THỨ TỰ nhóm + lá đi theo đúng sidebar (NAV_ITEMS ở components/shell/app-shell.tsx,
 * anh Trung chốt 18/11/2026) — hộp Phân quyền hiện cây này nên chủ shop phải
 * thấy cùng một trình tự với menu bên trái.
 *
 * Đây CHỈ là lớp trải nghiệm (ẩn menu, chặn vào trang); lớp chặn thật nằm ở
 * backend (requirePermission trên từng nhóm API). DB lưu KHÓA LÁ; trạng thái
 * nút cha (checked/indeterminate) suy từ các lá lúc render.
 */

export interface PermissionLeaf {
  key: string;
  label: string;
}

export interface PermissionNode {
  key: string;
  label: string;
  /** Không có children = chính nó là LÁ (mục nguyên khối như "orders", "koc"). */
  children?: PermissionLeaf[];
}

export const PERMISSION_TREE: PermissionNode[] = [
  { key: "dashboard", label: "Tổng quan" },
  { key: "orders", label: "Đơn hàng" },
  {
    key: "warehouse",
    label: "Quản lý Kho",
    children: [
      { key: "warehouse.products", label: "Tổng kho & Sản phẩm trên sàn" },
      // 03/12/2026: bán tại quầy (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md). Lá này cũng là cổng vào gian "Cửa hàng":
      // thu ngân chỉ cần đúng lá này, không cần được gán gian, không thấy giá vốn.
      { key: "warehouse.pos", label: "Bán tại quầy" },
      { key: "warehouse.returns", label: "Đối soát đơn hoàn" },
      { key: "warehouse.shipping-alerts", label: "Đối soát phí ship" },
    ],
  },
  {
    key: "finance",
    label: "Quản lý Tài chính",
    children: [
      { key: "finance.analytics", label: "Báo cáo dòng tiền" },
      { key: "finance.realized-pnl", label: "Lãi/Lỗ Thực Hiện" },
      { key: "finance.fee-audit", label: "Kiểm toán phí sàn" },
      { key: "finance.expenses", label: "Thu chi vận hành" },
      // 03/12/2026: công nợ khách hàng + công nợ nhà cung cấp (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24).
      { key: "finance.debts", label: "Công nợ" },
      { key: "finance.cost-prices", label: "Cấu hình Giá vốn" },
    ],
  },
  {
    key: "ads",
    label: "Trợ lý quảng cáo",
    children: [
      { key: "ads.shopee", label: "Quảng cáo Shopee" },
      { key: "ads.lazada", label: "Quảng cáo Lazada" },
      { key: "ads.tiktok", label: "Quảng cáo TikTok" },
    ],
  },
  {
    key: "operations",
    label: "Trợ lý vận hành",
    children: [
      { key: "operations.chat", label: "Trợ lý Chat" },
      { key: "operations.reviews", label: "Phản hồi đánh giá" },
      { key: "operations.loss-orders", label: "Cảnh báo & P&L Sản phẩm" },
      // 29/10/2026: không còn trang riêng — lá này mở tab "Cấu hình tự động"
      // trong Phản hồi đánh giá (+ quyền ghi cấu hình ở backend).
      { key: "operations.ai-rules", label: "Cấu hình tự động (đánh giá)" },
      { key: "operations.copy-listing", label: "Sao chép sản phẩm" },
      { key: "operations.flash-sale", label: "Tạo flash sale tự động" },
      { key: "operations.pricing", label: "Tính giá bán" },
    ],
  },
  { key: "koc", label: "Mạng lưới KOC & Marketing" },
  { key: "invoicing", label: "Hóa đơn & Thuế" },
];

/** Mọi khóa LÁ hợp lệ — thứ duy nhất nằm trong User.permissions. */
export const ALL_LEAF_KEYS: readonly string[] = PERMISSION_TREE.flatMap((n) =>
  n.children ? n.children.map((c) => c.key) : [n.key]
);

const LEAF_SET = new Set(ALL_LEAF_KEYS);

/**
 * Nhân viên có quyền `key` không?
 *  - key là LÁ  → phải có đúng lá đó.
 *  - key là NHÓM → có BẤT KỲ lá nào của nhóm ("finance" khớp "finance.analytics").
 * ADMIN không đi qua hàm này — xem can() trong lib/permissions.ts.
 */
export function hasPermission(perms: readonly string[], key: string): boolean {
  if (LEAF_SET.has(key)) return perms.includes(key);
  const prefix = `${key}.`;
  return perms.some((p) => p === key || p.startsWith(prefix));
}

/** PRESET 1-click trên hộp thoại Phân quyền (khớp backend). */
export const PERMISSION_PRESETS: {
  key: string;
  label: string;
  description: string;
  permissions: string[];
}[] = [
  {
    key: "SALES",
    label: "Nhân viên vận hành",
    description: "Đơn hàng, kho, CSKH và Tổng quan — không thấy tài chính.",
    permissions: [
      "dashboard",
      "orders",
      "warehouse.products",
      "warehouse.returns",
      "operations.chat",
      "operations.reviews",
      "operations.ai-rules",
    ],
  },
  {
    key: "WAREHOUSE",
    label: "Nhân viên kho",
    description: "Đơn hàng và toàn bộ nghiệp vụ kho, kể cả đối soát phí ship.",
    permissions: [
      "orders",
      "warehouse.products",
      "warehouse.returns",
      "warehouse.shipping-alerts",
    ],
  },
  {
    key: "CASHIER",
    label: "Thu ngân",
    description: "Chỉ bán tại quầy: lập hóa đơn, in phiếu, xem hóa đơn của chính mình — không thấy giá vốn và tài chính.",
    permissions: ["warehouse.pos"],
  },
  {
    key: "ACCOUNTANT",
    label: "Kế toán",
    description: "Toàn bộ Tài chính, Hóa đơn & Thuế và Tổng quan.",
    permissions: [
      "dashboard",
      "finance.analytics",
      "finance.realized-pnl",
      "finance.fee-audit",
      "finance.expenses",
      "finance.debts",
      "finance.cost-prices",
      "invoicing",
    ],
  },
];

/**
 * CÂY QUYỀN CỦA TÀI KHOẢN HUBSELL PACKING (26/12/2026, lib/packing.ts): tài khoản chỉ quay video đóng hàng nên nhân viên chỉ
 * có hai việc. KHÔNG phải cây quyền mới — là hai LÁ có sẵn của PERMISSION_TREE (cùng khóa, máy chủ kiểm như cũ), chỉ đổi
 * nhãn theo việc người đóng hàng làm: lá "Đơn hàng" là quyền quay video đóng hàng, lá "Đối soát đơn hoàn" là quyền quay video
 * khui hàng hoàn (backend services/pack-video/access.ts). Tài khoản Packing mở Hubsell thì nhân viên giữ nguyên hai lá đó.
 */
export const PACKING_PERMISSION_TREE: PermissionNode[] = [
  { key: "orders", label: "Quay video đóng hàng" },
  { key: "warehouse.returns", label: "Quay video khui hàng hoàn" },
];

// ============================================================
// CÂY QUYỀN ĐIỀU HÀNH HUBSELL (khối HQ) — dành cho nhân viên của CHÍNH công ty
// Hubsell, do chủ nền tảng (cờ isPlatformAdmin) tạo. Họ làm việc trên khu
// /admin (dữ liệu toàn nền tảng), không đụng nghiệp vụ bán hàng của shop nào.
// ⚠️ GIỮ ĐỒNG BỘ với backend/src/platform-permission-registry.ts.
// Khóa luôn mang tiền tố "hq." nên không va chạm cây shop; hasPermission dùng
// chung được (lá khớp đúng chuỗi, nhóm "hq" khớp theo tiền tố).
// ============================================================

export const HQ_PERMISSION_TREE: PermissionNode[] = [
  { key: "hq.overview", label: "Tổng quan hệ thống" },
  { key: "hq.customers", label: "Khách hàng đăng ký" },
  { key: "hq.finance", label: "Kế toán nội bộ" },
  { key: "hq.marketing", label: "Marketing & Giới thiệu" },
  { key: "hq.webhooks", label: "Nhật ký Webhook" },
  { key: "hq.health", label: "Sức khỏe nền tảng" },
];

/** PRESET 1-click cho nhân viên điều hành (khớp backend). */
export const HQ_PERMISSION_PRESETS: {
  key: string;
  label: string;
  description: string;
  permissions: string[];
}[] = [
  {
    key: "HQ_SALE",
    label: "Sale / CSKH khách hàng",
    description: "Danh sách chủ shop đăng ký — chăm sóc, tư vấn khách hàng mới.",
    permissions: ["hq.customers"],
  },
  {
    key: "HQ_ACCOUNTANT",
    label: "Kế toán nội bộ",
    description: "Ví Hubsell toàn hệ thống + duyệt lệnh rút tiền hoa hồng giới thiệu.",
    permissions: ["hq.finance"],
  },
  {
    key: "HQ_MARKETING",
    label: "Marketing / Tiếp thị",
    description: "Hiệu quả chương trình giới thiệu + danh sách khách hàng đăng ký.",
    permissions: ["hq.marketing", "hq.customers"],
  },
  {
    key: "HQ_TECH",
    label: "Kỹ thuật vận hành",
    description: "Tổng quan hệ thống, nhật ký webhook và radar sức khỏe/sức chứa nền tảng.",
    permissions: ["hq.overview", "hq.webhooks", "hq.health"],
  },
  {
    key: "HQ_MANAGER",
    label: "Quản lý điều hành",
    description: "Toàn bộ khu Hệ thống Hubsell.",
    permissions: HQ_PERMISSION_TREE.flatMap((n) =>
      n.children ? n.children.map((c) => c.key) : [n.key]
    ),
  },
];

/**
 * Trang đích ưu tiên sau đăng nhập theo quyền — duyệt từ trên xuống, lấy trang
 * đầu tiên nhân viên vào được. Không có quyền nào → /guide (mở cho mọi người,
 * không gọi API dữ liệu nên không dội thêm lỗi 403).
 */
export const HOME_PRIORITY: { key: string; path: string }[] = [
  { key: "dashboard", path: "/" },
  { key: "orders", path: "/orders" },
  { key: "warehouse.products", path: "/products" },
  // Thu ngân (chỉ có lá này) đăng nhập là vào thẳng màn bán.
  { key: "warehouse.pos", path: "/pos" },
  { key: "warehouse.returns", path: "/warehouse/returns" },
  { key: "warehouse.shipping-alerts", path: "/warehouse/shipping-alerts" },
  { key: "operations.chat", path: "/operations-assistant/chat" },
  { key: "operations.reviews", path: "/operations-assistant/reviews" },
  // operations.loss-orders: trang đóng băng 27/11/2026 (chỉ còn chuyển hướng) — KHÔNG
  // để làm trang đích, kẻo nhân viên chỉ có lá này bị đẩy vòng tròn. Mở lại thì trả dòng:
  //   { key: "operations.loss-orders", path: "/operations-assistant/loss-orders" },
  { key: "operations.ai-rules", path: "/operations-assistant/reviews?tab=auto" },
  { key: "operations.copy-listing", path: "/operations-assistant/copy-listing" },
  { key: "operations.flash-sale", path: "/operations-assistant/flash-sale" },
  { key: "operations.pricing", path: "/operations-assistant/pricing" },
  { key: "finance.analytics", path: "/finance/analytics" },
  { key: "finance.realized-pnl", path: "/finance/realized-pnl" },
  { key: "finance.fee-audit", path: "/finance/fee-audit" },
  { key: "finance.expenses", path: "/finance/expenses" },
  { key: "finance.debts", path: "/finance/debts" },
  { key: "finance.cost-prices", path: "/finance/cost-prices" },
  { key: "ads.tiktok", path: "/ads/tiktok" },
  { key: "ads.shopee", path: "/ads/shopee" },
  { key: "ads.lazada", path: "/ads/lazada" },
  { key: "koc", path: "/koc-marketing/overview" },
  { key: "invoicing", path: "/invoicing/connect" },
];
