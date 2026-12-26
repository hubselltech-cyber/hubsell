/**
 * Bản sao RÚT GỌN từ backend/src/config/permission-registry.ts (convention chép
 * tay giữa các package). ADMIN không đi qua hasPermission — chủ shop toàn quyền.
 */
export function hasPermission(perms: readonly string[], key: string): boolean {
  if (perms.includes(key)) return true;
  const prefix = `${key}.`;
  return perms.some((p) => p.startsWith(prefix));
}

import type { AuthUser } from "../types/api";
import { isPackingOnly, PACKING_HOME_PATH } from "./packing";

/**
 * NGƯỜI NÀY ĐƯỢC THẤY GÌ TRÊN APP — một nguồn duy nhất cho thanh tab, cổng vào
 * từng màn và từng khối trong màn (23/11/2026, anh Trung: "nhân viên anh cấp
 * full quyền nhưng vào thì lại không đủ"). Trước đó app chia cứng theo VAI: nhân
 * viên nào cũng chỉ có Kho · QR · Cấu hình dù chủ shop đã tick đủ quyền. Nay theo
 * đúng luật "tick gì thấy nấy" của web và đúng cửa quyền từng API ở backend/app.ts:
 *
 *   overview   Trang chủ → Tổng quan     /api/analytics            → "dashboard"
 *   finance    Trang chủ → Tài chính     /api/finance/analytics    → "finance.analytics"
 *              (cũng là quyền xem khối TIỀN ở Tổng quan — cùng một nguồn số)
 *   ads        Trang chủ → Quảng cáo     /api/quang-cao            → "ads.*"
 *   orders     tab Đơn hàng + nút QR     /api/orders               → "orders"
 *   stock      Kho → Tồn kho             /api/products, /inventory → "warehouse.products" | "orders"
 *   returns    Kho → Đơn hoàn            /api/warehouse            → "warehouse.returns"
 *   pos        Kho → Bán tại quầy        /api/pos                  → "warehouse.pos" (LÁ: so đúng chữ)
 *   productCreate màn Thêm sản phẩm      /api/sao-chep-san-pham    → "operations.copy-listing"
 *   productEdit   sửa sản phẩm kho      PUT /api/products/:id/group → "warehouse.products" (LÁ riêng: quyền "orders"
 *              chỉ mở nhập / xuất tồn, không mở sửa giá / tên / phân loại)
 *   productCost   thấy + sửa giá vốn kho canSeeFinancials (backend middleware/auth.ts) → nhánh "finance"
 *   orderPnl   tab Lãi lỗ đơn hàng       /api/finance/realized-pnl → "finance.realized-pnl"
 *              (tab thứ hai trong hộp chi tiết đơn — tiền lãi là số TÀI CHÍNH, không đi theo quyền "orders")
 *   costPrices màn Giá vốn               /api/finance/sku-products → "finance.cost-prices"
 *   expenses   màn Chi phí vận hành      /api/expenses             → "finance.expenses"
 *
 * `owner` = việc CHỈ chủ shop làm được dù nhân viên có đủ mọi quyền: nối gian
 * hàng, cài đặt thông báo, Trợ lý Hubsell, gói dịch vụ (backend gác adminOnly).
 *
 * `notifications` = có chuông + nhận tin đẩy (23/11/2026). Nhân viên có chuông khi
 * có ít nhất một quyền ứng với một mục thông báo — chép bảng CATEGORY_PERMISSIONS ở
 * backend/src/services/notification-access.ts; máy chủ tự lọc từng dòng theo quyền
 * + gian được giao, app chỉ quyết có vẽ chuông hay không.
 *
 * `packing` = tài khoản Hubsell Packing (26/12/2026, lib/packing.ts): chỉ quay video đóng hàng, không có gian. Mọi khu
 * của Hubsell (Trang chủ, Đơn hàng, Kho, chuông…) TẮT hết dù là chủ shop — các màn đó chỉ có số 0 và lời mời nối gian.
 * Thanh tab còn Quay video · Cấu hình. Quay được kiểu nào vẫn do máy chủ trả ở `features.packVideoCaps`.
 */
export interface AppAccess {
  owner: boolean;
  overview: boolean;
  finance: boolean;
  ads: boolean;
  adsShopee: boolean;
  adsLazada: boolean;
  adsTiktok: boolean;
  /** Có ít nhất một trang của Trang chủ → có tab Trang chủ. */
  home: boolean;
  orders: boolean;
  stock: boolean;
  returns: boolean;
  /**
   * Bán tại quầy (03/12/2026) — cửa vào tab con của Kho. Việc cụ thể được làm TRONG quầy (xem cả quầy hay chỉ
   * hóa đơn của mình, hủy, trả hàng…) do máy chủ trả ở GET /api/pos/context → `can`, app không tự suy.
   */
  pos: boolean;
  /** Có ít nhất một tab con của Kho → có tab Kho. */
  warehouse: boolean;
  /**
   * Thêm sản phẩm vào Tổng kho ngay trên app (04/12/2026, màn /product-new) — cùng cửa với đường máy chủ
   * POST /api/sao-chep-san-pham/warehouse-only: lá "operations.copy-listing" (như nút "Tạo sản phẩm" của web).
   */
  productCreate: boolean;
  /**
   * Sửa sản phẩm kho trên app (11/12/2026): tab Giá bán trong hộp mẫu ở Kho › Tồn kho + màn Sửa sản phẩm. Cùng cửa
   * với PUT /api/products/:id/group — nhân viên chỉ có quyền Đơn hàng vẫn nhập / xuất tồn như trước, không sửa giá.
   */
  productEdit: boolean;
  /**
   * Được thấy và sửa GIÁ VỐN của sản phẩm kho (tab Giá vốn của hộp mẫu) — chép luật canSeeFinancials của máy chủ:
   * chủ shop hoặc có ít nhất một quyền trong nhánh "finance". Máy chủ vẫn là bên quyết (`costPriceHidden`).
   */
  productCost: boolean;
  /**
   * Tab "Lãi lỗ đơn hàng" trong hộp chi tiết đơn (10/12/2026): giá vốn + lợi nhuận của từng đơn. Cùng lá với trang
   * Lãi/Lỗ thực hiện của web — nhân viên kho / vận hành không có lá này thì hộp chi tiết đơn y như trước.
   */
  orderPnl: boolean;
  costPrices: boolean;
  expenses: boolean;
  notifications: boolean;
  /** Tài khoản Hubsell Packing → tab Quay video thay cho mọi tab làm việc của Hubsell. */
  packing: boolean;
}

/** Quyền nào mở ít nhất một mục thông báo cho nhân viên (bản sao notification-access.ts). */
const NOTIFICATION_PERMISSION_KEYS = [
  "orders",
  "warehouse.returns",
  "warehouse.products",
  "finance.analytics",
  "invoicing",
  "ads",
  "koc",
] as const;

type AccessUser = Pick<AuthUser, "role" | "permissions" | "features">;

export function accessOf(user: AccessUser | null | undefined): AppAccess {
  const owner = user?.role === "ADMIN";
  const perms = user?.permissions ?? [];
  const packing = isPackingOnly(user);
  // Tài khoản Hubsell Packing: không quyền nào của Hubsell được tính, kể cả với chủ shop.
  const can = (key: string) => !packing && (owner || (!!user && hasPermission(perms, key)));
  const overview = can("dashboard");
  const finance = can("finance.analytics");
  const adsShopee = can("ads.shopee");
  const adsLazada = can("ads.lazada");
  const adsTiktok = can("ads.tiktok");
  const ads = adsShopee || adsLazada || adsTiktok;
  const orders = can("orders");
  const stock = can("warehouse.products") || orders;
  const returns = can("warehouse.returns");
  const pos = can("warehouse.pos");
  return {
    owner,
    overview,
    finance,
    ads,
    adsShopee,
    adsLazada,
    adsTiktok,
    home: overview || finance || ads,
    orders,
    stock,
    returns,
    pos,
    warehouse: stock || returns || pos,
    orderPnl: can("finance.realized-pnl"),
    productCreate: can("operations.copy-listing"),
    productEdit: can("warehouse.products"),
    productCost: can("finance"),
    costPrices: can("finance.cost-prices"),
    expenses: can("finance.expenses"),
    notifications: NOTIFICATION_PERMISSION_KEYS.some(can),
    packing,
  };
}

/**
 * Tab mang nút CHUÔNG — tab đầu tiên người này có (Trang chủ → Đơn hàng → Kho), để
 * mở app là thấy chuông ngay. Chủ shop luôn là Trang chủ (như trước). null = không chuông.
 */
export function bellTabFor(
  user: AccessUser | null | undefined
): "home" | "orders" | "warehouse" | null {
  const a = accessOf(user);
  if (!a.notifications) return null;
  if (a.home) return "home";
  if (a.orders) return "orders";
  if (a.warehouse) return "warehouse";
  return null;
}

/**
 * Màn mở đầu sau đăng nhập = tab ĐẦU TIÊN người này có, theo thứ tự thanh tab
 * (Trang chủ → Đơn hàng → Kho). Không có tab nào thì ra màn "chưa có quyền". Tài khoản Hubsell Packing vào thẳng
 * tab Quay video.
 */
export function homePathFor(user: AuthUser): string {
  const a = accessOf(user);
  if (a.packing) return PACKING_HOME_PATH;
  if (a.home) return "/(admin)/home";
  if (a.orders) return "/(admin)/orders";
  if (a.warehouse) return "/(admin)/warehouse";
  return "/no-access";
}
