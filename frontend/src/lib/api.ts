// Lớp gọi API tới backend Hubsell (kèm token đăng nhập).

import { apiBaseForPath, trustedApiBase } from "./api-base";
import { rangeToQuery, type DateRange } from "./date-range";
// packing.ts chỉ nhập KIỂU từ tệp này nên không thành vòng nhập lúc chạy.
import { rememberLastProduct } from "./packing";
import type {
  ShipDiffParts,
  ShipGuaranteeGap,
  ShipOutboundDetail,
  ShipSurchargeItem,
  ShippingDiffReason,
  ShippingDiffReasonFilter,
} from "./shipping-diff-reason";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const TOKEN_KEY = "hubsell_token";
const USER_KEY = "hubsell_user";

/**
 * Địa chỉ gốc cho một lượt gọi (lát S8, lib/api-base.ts): đường của Hubsell Packing đi qua địa chỉ riêng nếu máy chủ đã
 * báo trong `user.features.apiBase` (bản lưu ở máy) hoặc bản dựng có NEXT_PUBLIC_PACKING_API_URL; không thì địa chỉ chung.
 * Đọc bản lưu theo chuỗi thô và nhớ kết quả: mỗi lượt gọi không phải phân tích lại JSON.
 */
let apiBaseMemo: { raw: string | null; packing: string | null } | null = null;
function apiBase(path: string): string {
  if (typeof window === "undefined") return API_URL;
  const raw = localStorage.getItem(USER_KEY);
  if (!apiBaseMemo || apiBaseMemo.raw !== raw) {
    let fromServer: string | undefined;
    try {
      fromServer = raw ? (JSON.parse(raw) as AuthUser).features?.apiBase?.packing : undefined;
    } catch {
      fromServer = undefined;
    }
    apiBaseMemo = { raw, packing: trustedApiBase(fromServer ?? process.env.NEXT_PUBLIC_PACKING_API_URL, API_URL) };
  }
  return apiBaseForPath(path, API_URL, { packing: apiBaseMemo.packing });
}

// ----- Quản lý token đăng nhập (lưu trong trình duyệt) -----

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

// ----- Lưu thông tin người đăng nhập (để biết vai trò Admin/Staff) -----

/** Sự kiện phát mỗi lần hồ sơ người đăng nhập trong trình duyệt được ghi lại (lib/use-feature.ts nghe). */
export const STORED_USER_EVENT = "hubsell:stored-user";

export function setStoredUser(user: AuthUser) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  // Trang đăng nhập dùng dấu này để hiện đúng mặt Hubsell / Hubsell Packing sau khi đăng xuất (lib/packing.ts).
  rememberLastProduct(user);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STORED_USER_EVENT));
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

// Lỗi API có kèm mã HTTP + mã lỗi để giao diện xử lý
// (ví dụ 401 → chuyển về trang đăng nhập; code NO_CHANNEL → hiện màn hình onboarding)
export class ApiError extends Error {
  status: number;
  code?: string;
  /**
   * Khi backend CHỦ ĐỘNG KHÔNG LÀM một việc (vd không lập hóa đơn điều chỉnh vì
   * không xác nhận được hóa đơn gốc): chuyện gì đang xảy ra + việc nên làm, tách
   * riêng để giao diện trình bày thành hộp giải thích. `message` vẫn mang cả hai.
   */
  reason?: string;
  suggestion?: string;
  /** Máy chủ bảo chờ ít nhất ngần này trước khi thử lại (tiêu đề Retry-After của 429 / 503); không có thì bỏ trống. */
  retryAfterMs?: number;
  /**
   * Nguyên thân phản hồi lỗi (JSON) khi máy chủ gửi kèm dữ liệu để giao diện dựng hộp hỏi lại — vd Bán tại quầy
   * trả `changes` (giá vừa đổi) / `lines` (dòng không đủ hàng). Không có thân JSON thì bỏ trống.
   */
  body?: Record<string, unknown>;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Câu lỗi để hiện toast: message tiếng Việt của backend (ApiError) hoặc message lỗi thường. */
export function apiErrorMessage(err: unknown, fallback = "Có lỗi xảy ra, thử lại sau."): string {
  if (err instanceof ApiError) return err.message;
  const m = (err as Error)?.message;
  return typeof m === "string" && m ? m : fallback;
}

// Hàm gọi API dùng chung: tự gắn token, tự đọc thông báo lỗi tiếng Việt từ backend
/**
 * Gắn ?from=&to= vào endpoint báo cáo. Không truyền range thì giữ nguyên URL
 * (backend hiểu là xem toàn bộ lịch sử).
 */
/**
 * Bộ lọc phân tầng của các trang báo cáo, khớp với component ChannelFilter.
 * Cả hai trường rỗng = xem toàn bộ gian hàng trong quyền của mình.
 */
export interface ChannelFilterQuery {
  channelName?: ChannelName | "";
  channelId?: string;
}

/** Đổi bộ lọc phân tầng thành query param cho backend. */
export function channelFilterToQuery(
  filter?: ChannelFilterQuery
): Record<string, string> {
  if (!filter) return {};
  const q: Record<string, string> = {};
  if (filter.channelName) q.channelName = filter.channelName;
  if (filter.channelId) q.channelId = filter.channelId;
  return q;
}

/**
 * Gắn bộ lọc báo cáo vào URL: khoảng thời gian và phạm vi gian hàng.
 */
function withRange(
  path: string,
  range?: DateRange,
  channel?: ChannelFilterQuery
): string {
  const params = new URLSearchParams({
    ...rangeToQuery(range),
    ...channelFilterToQuery(channel),
  });
  const qs = params.toString();
  if (!qs) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${qs}`;
}

/**
 * Mã lỗi khi request KHÔNG RỜI KHỎI TRÌNH DUYỆT (fetch ném TypeError "Failed to
 * fetch"): mất mạng, hoặc tiện ích chặn quảng cáo hủy request (sự cố 25/09:
 * EasyList chặn "||onrender.com/api/ads/" → đã đổi sang /api/quang-cao, nhưng
 * vẫn giữ câu báo này cho các bộ lọc khác). status = 0 vì không có phản hồi HTTP.
 */
export const NETWORK_BLOCKED_CODE = "NETWORK_BLOCKED";

function networkErrorMessage(): string {
  const host = typeof window !== "undefined" ? window.location.host : "";
  return (
    `Không kết nối được tới máy chủ Hubsell. Nếu mạng vẫn bình thường, ` +
    `nhiều khả năng trình duyệt hoặc tiện ích chặn quảng cáo (AdBlock, uBlock, Cốc Cốc, Brave) ` +
    `đang chặn kết nối — hãy tắt chặn quảng cáo cho trang${host ? ` ${host}` : " này"} rồi tải lại.`
  );
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${apiBase(path)}${path}`, {
      ...options,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers ?? {}),
      },
    });
  } catch (err) {
    // AbortError là do chính mã gọi hủy (đổi trang / đổi bộ lọc) → giữ nguyên
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, networkErrorMessage(), NETWORK_BLOCKED_CODE);
  }

  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    let code: string | undefined;
    const detail: { reason?: unknown; suggestion?: unknown } = {};
    let errorBody: Record<string, unknown> | undefined;
    try {
      const body = await res.json();
      if (body && typeof body === "object" && !Array.isArray(body)) errorBody = body as Record<string, unknown>;
      if (body?.error) message = body.error;
      if (body?.code) code = body.code;
      detail.reason = body?.reason;
      detail.suggestion = body?.suggestion;
    } catch {
      // giữ thông báo mặc định
    }
    // Chủ shop vừa RÚT QUYỀN giữa phiên làm việc của nhân viên → phát tín hiệu
    // cho AppShell refetch /me để sidebar cập nhật ngay (trang hiện tại tự lo
    // hiển thị AccessDenied qua nhánh 403 sẵn có của nó).
    if (
      res.status === 403 &&
      code === "PERMISSION_DENIED" &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new CustomEvent("hubsell:permission-denied"));
    }
    const apiError = new ApiError(res.status, message, code);
    if (errorBody) apiError.body = errorBody;
    const retryAfterSec = Number(res.headers.get("Retry-After"));
    if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) apiError.retryAfterMs = retryAfterSec * 1000;
    if (typeof detail.reason === "string") apiError.reason = detail.reason;
    if (typeof detail.suggestion === "string") apiError.suggestion = detail.suggestion;
    throw apiError;
  }

  return res.json();
}

// ----- Kiểu dữ liệu -----

export type ChannelName = "SHOPEE" | "LAZADA" | "TIKTOK" | "OFFLINE";

/**
 * Vai trò tài khoản (mô hình 10/08).
 * - ADMIN     : chủ shop, toàn quyền
 * - SALES     : NHÂN VIÊN — vào được gì do CÂY PHÂN QUYỀN (permissions) quyết,
 *               phạm vi gian hàng do chủ shop phân công
 * - WAREHOUSE : vai trò cũ, đã migration hết về SALES — giữ trong type để đọc
 *               được dữ liệu cũ, KHÔNG cấp mới
 */
export type Role = "ADMIN" | "SALES" | "WAREHOUSE";

export const ROLE_META: Record<
  Role,
  { label: string; description: string; className: string }
> = {
  ADMIN: {
    label: "Chủ shop",
    description: "Toàn quyền: mọi gian hàng, mọi báo cáo tài chính.",
    className: "bg-violet-50 text-violet-700 border-violet-200",
  },
  SALES: {
    label: "Nhân viên",
    description:
      "Vào được những chức năng được tick trong cây phân quyền, trên những gian hàng được phân công.",
    className: "bg-sky-50 text-sky-700 border-sky-200",
  },
  WAREHOUSE: {
    label: "Nhân viên kho",
    description: "Vai trò cũ — đã chuyển sang mô hình cây phân quyền.",
    className: "bg-amber-50 text-amber-700 border-amber-200",
  },
};

export interface AuthUser {
  id: string;
  /** Null với tài khoản NHÂN VIÊN kiểu "chủ/nhânviên" (không cần email). */
  email: string | null;
  /** Tên đăng nhập (thay thế được email ở ô login). Null với user cũ chưa đặt. */
  username?: string | null;
  /** Tên đăng nhập NHÂN VIÊN (nửa phải của "chủ/nhânviên"). Null với chủ shop. */
  staffUsername?: string | null;
  fullName: string;
  /** Quốc gia ISO 3166-1 alpha-2, mặc định "VN". */
  country?: string;
  /** SĐT chuẩn E.164 (vd "+84912345678") — nền cho OTP SMS/WhatsApp sau này. */
  phone?: string | null;
  /** Ảnh đại diện data URL base64 (~256px). Null/vắng mặt = icon mặc định. */
  avatar?: string | null;
  role: Role;
  /**
   * Cây quyền của NHÂN VIÊN — mảng khóa lá của permission-registry. Chủ shop
   * không cần (toàn quyền). Chỉ là lớp ẩn/hiện menu; lớp chặn thật ở backend.
   */
  permissions?: string[];
  /**
   * Quản trị NỀN TẢNG Hubsell (khác ADMIN của shop) — mở mục "Hệ thống" trên
   * sidebar (/admin). Chỉ gán được bằng script phía server, FE chỉ đọc.
   */
  isPlatformAdmin?: boolean;
  /**
   * Thuộc KHÔNG GIAN ĐIỀU HÀNH HUBSELL: chủ nền tảng, hoặc nhân viên do chủ
   * nền tảng tạo (quyền toàn lá hq.*). Backend tính sẵn (login + /me) — FE dựa
   * vào đây để vẽ sidebar Điều hành thay sidebar shop và bỏ màn chặn
   * onboarding "kết nối gian hàng".
   */
  platformWorkspace?: boolean;
  /**
   * false = tài khoản Google chưa từng đặt mật khẩu (passwordHash chỉ là chuỗi
   * ngẫu nhiên) → Cài đặt hiện "Đặt mật khẩu" không đòi mật khẩu hiện tại.
   * Chỉ /api/auth/me trả; object lưu từ login không có (undefined).
   */
  hasPassword?: boolean;
  /**
   * CỔNG TÍNH NĂNG do máy chủ quyết (login + /me) — web chỉ hiển thị theo. Vắng mặt = chưa mở.
   * packVideo: "Video đóng hàng" (docs/VIDEO-DONG-HANG-THIET-KE.md mục 3). Đọc qua lib/features.ts.
   * packVideoCaps (24/11/2026, mục 28): người này quay đóng / quay khui / làm việc của chủ (tải về, thống kê,
   * đơn hoàn, sổ tiền, mua giờ) được không — nhân viên của chủ đã mở vào được theo quyền có sẵn.
   */
  features?: {
    /** "consent" = cổng đã mở nhưng chủ shop chưa bấm đồng ý lần đầu (26/11/2026). */
    packVideo?: "open" | "locked" | "consent";
    packVideoCaps?: { pack?: boolean; unbox?: boolean; manage?: boolean };
    /**
     * Tài khoản HUBSELL PACKING (26/12/2026): chủ shop ở gói chỉ quay video đóng hàng, không nối gian → web vẽ khung gọn
     * (lib/packing.ts). Máy chủ quyết theo gói của chủ shop; nhân viên theo chủ. Vắng / false = tài khoản Hubsell thường.
     */
    packingOnly?: boolean;
    /**
     * Quyền dùng từng sản phẩm của chủ shop (máy chủ services/entitlements.ts, 27/12/2026): active · expired · none.
     * Máy chủ bản cũ không trả. Dùng khi cần phân biệt "chưa có Hubsell" với "Hubsell hết hạn".
     */
    products?: { hubsell: "active" | "expired" | "none"; packing: "active" | "expired" | "none" };
    /** Địa chỉ API riêng của từng sản phẩm con, nếu máy chủ có (lát S8, lib/api-base.ts). Vắng = gọi chung địa chỉ. */
    apiBase?: { packing?: string };
    /**
     * Tài khoản vừa mở Hubsell từ Hubsell Packing (lát 2): máy chủ đang gắn video cũ vào đơn → trang video hiện dòng tiến độ
     * (chi tiết lấy ở GET /api/subscription/conversion). Vắng = không có gì để hiện.
     */
    videoRematch?: boolean;
  };
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface Product {
  id: string;
  skuCode: string;
  /** Tên MẪU hàng (không kèm phân loại). */
  productName: string;
  /** Phân loại (màu / size) — null = sản phẩm đơn. Tách khỏi tên từ 22/10/2026. */
  variantName?: string | null;
  /** Khóa gom cha–con (các phân loại cùng mẫu); null = dòng đứng một mình. */
  groupKey?: string | null;
  imageUrl?: string | null;
  /** Vắng mặt khi người đang xem không được phép biết giá vốn (SALES/WAREHOUSE). */
  costPrice?: string | number;
  sellingPrice: string | number;
  quantityInStock: number;
  /**
   * Số đang bị GIỮ bởi đơn sàn chưa chốt (UNPAID) — khả dụng thật =
   * quantityInStock − holdQuantity. Optional vì dữ liệu cũ có thể chưa có.
   */
  holdQuantity?: number;
  /** Thuế & Hóa đơn (module đang dựng khung — giữ chỗ). */
  taxName?: string | null;
  /** % thuế suất GTGT đầu ra: 0 / 5 / 8 / 10. */
  vatRate?: number;
  /** Đơn vị tính in hóa đơn của SKU — null = dùng mặc định của shop. */
  unitName?: string | null;
  /** Tồn an toàn riêng của SKU — null/vắng = dùng mặc định toàn shop. */
  safetyStock?: number | null;
  /**
   * MÃ VẠCH QUẢN LÝ (05/11/2026): mã để kho quét / in tem — 13 số hệ thống tự sinh, hoặc mã khách
   * nhập (hàng có sẵn mã nhà sản xuất). null = sản phẩm cũ chưa được điền. Mã SKU là mã khớp với sàn.
   */
  barcode?: string | null;
  /** false = NGỪNG KINH DOANH (24/09): ẩn khỏi bảng mặc định, không cảnh báo hết hàng. */
  isActive?: boolean;
  /**
   * Tồn theo vị trí (đợt B) — chỉ các vị trí có số ≠ 0; rỗng khi shop chưa dùng vị trí. `quantity` =
   * phần BÁN ĐƯỢC tại vị trí, `committed` = phần đang giữ cho đơn đã chốt tại đó (hàng trong kho tại
   * vị trí = quantity + committed).
   */
  stockLevels?: { locationId: string; quantity: number; committed?: number }[];
  /**
   * KHO CHUẨN QUỐC TẾ (20/11/2026) — cách hiển thị tồn của shop chứa sản phẩm này (máy chủ gắn vào
   * từng dòng). Đọc số tồn qua lib/stock-model.ts, không lấy thẳng quantityInStock làm "tồn kho".
   */
  stockModel?: StockModel;
  /** Hàng TRONG KHO = sổ + đang giữ cho đơn đã chốt + ô không bán (số của cột Tồn kho ở cách ON_HAND). */
  onHand?: number;
  /**
   * Đang giữ = đơn đã chốt chưa giao + đơn chưa thanh toán + phần các gian đang giữ cho Flash Sale
   * (cột Đang giữ ở cách ON_HAND).
   */
  heldQuantity?: number;
  /** Phần từng gian đang giữ cho Flash Sale (đã nằm trong heldQuantity) — để ô Đang giữ nói rõ là của gian nào. */
  promoHolds?: { shopName: string; channelName: ChannelName; quantity: number }[];
  /** Hàng ở các ô "không bán" (hàng lỗi / chờ kiểm). */
  unsellableQuantity?: number;
  createdAt: string;
  /**
   * "CÓ THỂ BÁN" = tồn − đang giữ − tồn an toàn. ĐƯỢC ÂM từ 23/12/2026 (âm = số cái sẽ bán vượt nếu phần
   * đang giữ bán hết). Số Hubsell GỬI lên từng gian nằm ở channelLinks[].expectedStock (không bao giờ âm).
   */
  availableToSell?: number;
  /**
   * CHỜ GIAO (11/11/2026): số đã trừ khỏi Tồn kho cho đơn đã chốt nhưng CHƯA giao cho đơn vị vận
   * chuyển — hàng vẫn nằm trong kho. Chỉ có khi gọi danh sách với `awaiting: true`.
   */
  awaitingShip?: number;
  /** Số đơn đang giữ phần chờ giao đó. */
  awaitingShipOrders?: number;
  /** Tồn an toàn đang áp cho SKU (riêng hoặc mặc định toàn shop). */
  safetyStockEffective?: number;
  /** Ngưỡng cảnh báo sắp hết hàng riêng SKU — null/vắng = dùng mặc định shop, 0 = tắt. */
  lowStockThreshold?: number | null;
  /** Ngưỡng đang áp (riêng ?? mặc định shop); 0 = không cảnh báo. */
  lowStockThresholdEffective?: number;
  /** Tồn khả dụng (tồn − giữ) đang ≤ ngưỡng cảnh báo. */
  isLowStock?: boolean;
  /** Tóm tắt các SKU sàn ĐANG BÁN đã nối (cột "Bán trên" của hub Hàng hóa) — không gồm phân loại sàn đã gỡ. */
  channelLinks?: {
    channelSku: string;
    channelName: ChannelName;
    shopName: string;
    /** Tên phân loại trên sàn (fallback hiển thị khi SKU kho chưa có phân loại). */
    variantName?: string | null;
    /** Mã sản phẩm / mã phân loại trên sàn (tách từ externalId như bảng Giá vốn). */
    itemId?: string | null;
    modelId?: string | null;
    stockSyncEnabled?: boolean;
    /** Số sàn đang hiện (lần đẩy/đọc gần nhất) — chip "DarkMan 479". */
    channelStock?: number | null;
    /** Số Hubsell gửi cho phân loại này: bể chung (không âm), cộng phần gian đang giữ cho Flash Sale. */
    expectedStock?: number;
    /** Phần gian này đang giữ cho Flash Sale (đã nằm trong expectedStock); 0 = không giữ. */
    reservedStock?: number;
    state?: ChannelStockState;
  }[];
  /** Số liên kết còn giữ tới phân loại sàn ĐÃ GỠ — không phải nơi đang bán, chỉ nhắc trong hộp "Bán trên". */
  delistedLinkCount?: number;
  /** Có SKU sàn đang LỆCH TỒN chưa xử lý (InventorySyncAlert mở). */
  hasSyncAlert?: boolean;
  /** Số sàn đang giữ ≠ có thể bán ở gian đang bật đồng bộ (không có job chờ). */
  stockMismatch?: boolean;
}

/** Trạng thái khớp tồn của MỘT gian với "có thể bán" Hubsell. */
export type ChannelStockState =
  | "off" // gian chưa bật đồng bộ
  | "pending" // đang có job chờ đẩy
  | "alert" // đẩy thất bại, cảnh báo mở
  | "match"
  | "mismatch"
  | "unknown";

/**
 * Cài đặt riêng của một SKU kho: tồn an toàn + ngưỡng cảnh báo sắp hết hàng.
 * null = quay về dùng mặc định toàn shop.
 */
export function updateProductStockSettings(
  productId: string,
  data: { safetyStock?: number | null; lowStockThreshold?: number | null }
) {
  return apiFetch<Product>(`/api/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export interface ProductListResponse {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Mặc định toàn shop — gợi ý placeholder cho hộp cài đặt riêng từng SKU. */
  safetyStockDefault?: number;
  lowStockDefault?: number;
  /** Bộ lọc đang áp (active mặc định) + số SKU đã ngừng bán để hiện chip. */
  status?: ProductStatusFilter;
  inactiveCount?: number;
  /** Số SKU đang bán toàn shop, không phụ thuộc bộ lọc — cho khối thiết lập. */
  activeCount?: number;
  /** view=grouped: `total` là số MẪU hàng, đây là số SKU khớp bộ lọc. */
  skuTotal?: number;
  /** Số SKU đang bán mà hết hàng (tồn ≤ 0) — chip "Hết hàng N". */
  outOfStockCount?: number;
  /** view=grouped khi đang lọc: TỔNG phân loại của từng mẫu (groupKey → số) để dòng cha ghi "1/6 phân loại". */
  groupTotals?: Record<string, number>;
  /** Cách hiển thị tồn + cách cộng tồn hàng hoàn của shop (kho chuẩn quốc tế, 20/11/2026). */
  stockModel?: StockModel;
  restockOnReturn?: RestockOnReturn;
}

/**
 * Shop ON_HAND còn "cộng khi sàn báo hủy": hàng của các đơn hủy sau giao đã cộng vào Tồn kho mà kho
 * CHƯA nhận kiện, tính trong `days` ngày gần nhất. Đường gọi riêng (26/11/2026) — bảng Tổng kho gọi
 * một lần lúc mở trang, không kèm theo từng lượt lật trang.
 */
export interface NotBackYet {
  units: number;
  orders: number;
  days: number;
}

export function fetchNotBackYet() {
  return apiFetch<NotBackYet>("/api/products/not-back-yet");
}

/** LEGACY = Tồn kho là sổ tồn bán (cách cũ); ON_HAND = Tồn kho là hàng trong kho (chuẩn quốc tế). */
export type StockModel = "LEGACY" | "ON_HAND";
/** Đơn hủy sau khi hàng rời kho: cộng lại tồn khi sàn báo hủy (cũ) hay khi kho nhận kiện (chuẩn). */
export type RestockOnReturn = "ON_CANCEL" | "ON_RECEIVE";

/** Hai cài đặt kho của shop — nhân viên cũng đọc được. */
export function fetchStockModel() {
  return apiFetch<{ stockModel: StockModel; restockOnReturn: RestockOnReturn }>("/api/inventory/stock-model");
}

export type ProductStatusFilter = "active" | "inactive" | "all";

export type InventoryLogType = "IMPORT" | "EXPORT" | "SYNC" | "ADJUST" | "TRANSFER";

export interface InventoryLog {
  id: string;
  productId: string;
  changeQuantity: number;
  type: InventoryLogType;
  reason: string | null;
  createdAt: string;
}

/** Một dòng NHẬT KÝ KHO (sổ toàn shop, 24/09) — kèm SKU, ai làm, đơn gây ra. */
export interface InventoryLogEntry extends InventoryLog {
  skuCode: string;
  productName: string;
  /** null = hệ thống (webhook sàn, worker, đồng bộ). */
  actor: { id: string; name: string } | null;
  /** Tồn TỔNG của SKU ngay sau bút toán (null ở dòng cũ trước 24/09). */
  balanceAfter?: number | null;
  /** Vị trí bị tác động (đợt B); null khi shop chưa dùng vị trí. */
  location?: { id: string; name: string } | null;
  /**
   * BA NGĂN SỐ (kho chuẩn quốc tế, 20/11/2026) — null ở dòng ghi trước ngày này.
   * kind: RESERVE giữ cho đơn · SHIP xuất cho đơn · RELEASE nhả giữ · RELEASE_INACTIVE thôi giữ (gian
   * không còn hoạt động) · RETURN nhận hàng hoàn · STOCKTAKE kiểm kê · SET sửa số · TRANSFER chuyển vị trí.
   */
  kind?: string | null;
  /** Phần đổi của "Đang giữ" ở bút toán này. */
  heldChange?: number | null;
  /** "Đang giữ" của SKU ngay sau bút toán. */
  heldAfter?: number | null;
  /** "Tồn kho" (hàng trong kho) của SKU ngay sau bút toán. */
  onHandAfter?: number | null;
  order: {
    id: string;
    orderCode: string;
    channelName: ChannelName;
    shopName: string;
  } | null;
}

export interface InventoryLogListResponse {
  items: InventoryLogEntry[];
  total: number;
  /** true = shop có nhiều hơn `total` dòng khớp bộ lọc; bảng chỉ lật tới `total` dòng gần nhất (trần đếm của máy chủ). */
  totalCapped?: boolean;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Cách hiển thị tồn của shop — ON_HAND thì bảng vẽ ba ngăn số. */
  stockModel?: StockModel;
}

/** Cảnh báo lệch tồn: đẩy tồn lên sàn thất bại sau đủ số lần retry. */
export interface InventorySyncAlert {
  id: string;
  shopName: string;
  channelSku: string | null;
  orderSn: string | null;
  /** Dòng 1 = chuyện gì + cần làm gì (tiếng người); sau "\n" = chi tiết kỹ thuật. */
  message: string;
  /** Nhãn ngắn 1 dòng cho seller (backend suy từ lỗi thô): "Sàn chưa cấp quyền…". */
  reason: string;
  createdAt: string;
  /** Tồn khả dụng HIỆN TẠI của SKU trên Hubsell — số chuẩn nút "Cập nhật tồn" sẽ đè lên sàn. */
  hubsellAvailable: number | null;
}

/** Một dòng nhật ký đối soát đẩy tồn lên sàn: [SKU, số cũ, số mới, kết quả]. */
export interface InventorySyncLog {
  id: string;
  shopName: string;
  channelSku: string;
  oldQuantity: number;
  newQuantity: number;
  status: "SUCCESS" | "FAILED";
  message: string | null;
  createdAt: string;
}

/** Tình trạng hàng hoàn về kho — khớp enum ReturnStatus ở backend */
export type ReturnStatus =
  | "NONE"
  | "AWAITING"
  | "RECEIVED"
  | "RECEIVED_INTACT"
  | "DAMAGED"
  | "CLAIM_SETTLED"
  | "WRITTEN_OFF";

/** Vòng đời đơn hàng — khớp enum ShippingStatus ở backend */
export type ShippingStatus =
  | "PENDING"
  | "PROCESSED"
  | "SHIPPING"
  | "DELIVERED"
  | "CANCELLED";

/** Đơn vị vận chuyển — khớp enum Carrier ở backend */
export type Carrier =
  | "SPX"
  | "GHTK"
  | "GHN"
  | "JT"
  | "VIETTEL_POST"
  | "NINJA_VAN"
  | "BEST"
  | "VNPOST"
  | "AHAMOVE"
  | "BE"
  | "XANH_SM"
  | "KHAC";

export interface OrderItemLine {
  id: string;
  productName: string;
  channelSku: string;
  /**
   * Chữ hiển thị máy chủ tách sẵn (19/11/2026, backend lib/order-line-display.ts) — đọc qua
   * lib/order-lines.ts `lineText`, đừng tự cắt `productName`. Máy chủ cũ không trả.
   */
  baseName?: string;
  /** Tên phân loại ("Đen, M"); null = sản phẩm đơn / không tách được. */
  variantName?: string | null;
  /** Mã người bán tự đặt; null khi `channelSku` là mã máy của sàn (không in ra). */
  sellerSku?: string | null;
  quantity: number;
  price: string | number;
  /** null = dòng chưa nối kho (05/11/2026) → nút "Nối" ngay trên bảng đơn. Vắng mặt ở payload cũ. */
  productId?: string | null;
  /** Dòng hàng đặt trước — sàn đóng dấu trên dòng (TikTok; 18/12/2026). Máy chủ cũ không trả. */
  isPreOrder?: boolean;
  /**
   * Ảnh PHẲNG backend đã chọn sẵn (listing sàn → payload đơn → kho gốc) —
   * đọc trường này trước; `product.imageUrl` chỉ là fallback cho web cũ.
   */
  imageUrl?: string | null;
  /** Ảnh sản phẩm gốc — null khi sản phẩm đã bị xoá hoặc chưa có ảnh */
  product?: { imageUrl: string | null } | null;
}

export interface Order {
  id: string;
  channelId: string;
  orderCode: string;
  customerName: string;
  customerPhone: string | null;
  totalAmount: string | number;
  paymentStatus: string;
  shippingStatus: ShippingStatus;
  carrier: Carrier | null;
  /** Tên hãng NGUYÊN VĂN sàn trả (AhaMove, GrabExpress…) — nguồn nhận diện đơn hỏa tốc */
  shippingCarrierName: string | null;
  /** Lời nhắn người mua để lại lúc đặt (sàn trả) — null = không có / đơn đồng bộ trước 09/12/2026 */
  buyerNote?: string | null;
  /** Ghi chú người bán gõ ở trang quản lý của sàn (Shopee, TikTok) */
  sellerNote?: string | null;
  trackingCode: string | null;
  /** Mã vận đơn CHIỀU HOÀN (kiện khách gửi trả — Shopee cấp mã riêng) */
  returnTrackingCode: string | null;
  packedAt: string | null;
  /** Mốc đã in phiếu giao hàng — null nghĩa là chưa in lần nào */
  labelPrintedAt: string | null;
  /** ĐÃ ĐÓNG GÓI (01/11/2026) — mốc quét kiện sau khi in; bước nội bộ, không liên quan sàn */
  packingDoneAt?: string | null;
  /** Tự chuẩn bị hàng (04/11/2026): máy đã chặn đơn này vì lỗi cứng, người phải làm tay; có lý do kèm. */
  autoArrangeBlockedAt?: string | null;
  autoArrangeBlockedReason?: string | null;
  /** Biên bản bàn giao đã liệt kê đơn — null = đã gói nhưng chưa bàn giao ship */
  handoverSheetId?: string | null;
  /** Số dòng hàng của đơn (0 với đơn cũ chưa ghi chi tiết) */
  itemCount: number;
  returnStatus: ReturnStatus;
  /** Sàn chốt hàng về shop (RETURN_REFUND) hay khách giữ hàng, chỉ hoàn tiền (REFUND_ONLY) */
  returnSolution?: "RETURN_REFUND" | "REFUND_ONLY" | null;
  /** Shopee báo yêu cầu hoàn này hoàn ÍT HƠN mức tối đa (hoàn tiền một phần) — chỉ để gắn nhãn (18/12/2026). null = sàn chưa trả dấu. */
  returnRefundAdjusted?: boolean | null;
  returnNote: string | null;
  returnedAt: string | null;
  /** Mốc sàn báo đơn bắt đầu hoàn — null khi chưa rõ */
  returnRequestedAt: string | null;
  /** Trạng thái yêu cầu hoàn nguyên văn sàn; "CANCELLED_AFTER_SHIP" = sàn hủy sau khi bàn giao, kiện quay đầu (29/10/2026) */
  platformReturnStatus?: string | null;
  /** KHÁCH XIN HỦY, chờ shop quyết (23/10/2026) — null = không có yêu cầu đang chờ */
  cancelRequestedAt?: string | null;
  /** Đơn có hàng đặt trước — sàn đóng dấu trên đơn (18/12/2026, lib/pre-order.ts). Máy chủ cũ không trả. */
  isPreOrder?: boolean;
  /** Đơn "Mẫu miễn phí" của TikTok — chỉ để gắn nhãn, số tiền vẫn theo sàn (18/12/2026). Máy chủ cũ không trả. */
  isSampleOrder?: boolean;
  /** Hạn sàn bắt shop gửi kiện đi; null = sàn chưa trả / đơn cũ chưa có. */
  shipByAt?: string | null;
  /** Số ngày chuẩn bị hàng sàn ghi trên đơn (chỉ Shopee). */
  prepDays?: number | null;
  /** Lý do khách nêu (nguyên văn sàn) */
  cancelRequestReason?: string | null;
  /** Hạn shop phải trả lời — null khi sàn không nêu */
  cancelRequestDueAt?: string | null;
  /** Tiền bưu cục/sàn đã đền (chỉ > 0 khi khiếu nại thắng) */
  compensationAmount: string | number;
  /** Mốc đã cộng lại tồn kho — có giá trị nghĩa là không cộng thêm lần nữa */
  stockRestoredAt: string | null;
  createdAt: string;
  /** labelArchiveEnabledAt: mốc gian bật Lưu vận đơn đã in (06/11/2026); null/thiếu = tắt. */
  channel: { channelName: ChannelName; shopName: string; labelArchiveEnabledAt?: string | null; isPos?: boolean };
  items?: OrderItemLine[];
}

export interface OrderListResponse {
  items: Order[];
  /** Số đơn theo từng trạng thái, để hiện badge trên tab */
  counts: Record<string, number>;
  /**
   * Số đơn theo từng dòng của ô lọc hãng (khóa "ALL" = mọi hãng, "EXPRESS", mã Carrier) — tính trong tab và các
   * bộ lọc đang bật, KHÔNG theo chính lọc hãng. Máy chủ cũ không trả (19/12/2026).
   */
  carrierCounts?: Record<string, number>;
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export type ExpenseCategory = "RENT" | "SALARY" | "PACKAGING" | "ADS" | "OTHER";
export type ExpenseType = "FIXED" | "VARIABLE";
export type TransactionDirection = "INCOME" | "EXPENSE";
export type FundSourceType = "PLATFORM_WALLET" | "BANK_ACCOUNT";

export interface OperatingExpense {
  id: string;
  direction: TransactionDirection;
  name: string;
  category: ExpenseCategory;
  type: ExpenseType;
  appliedSku: string | null; // SKU được gắn (chỉ với chi phí VARIABLE)
  amount: number;
  // Nguồn tiền áp dụng — để đối chiếu với bảng dòng tiền.
  // fundChannelId null + fundPlatform set = khoản CHUNG CẤP SÀN ("Lazada — Tất
  // cả shop"); cả hai null = khoản CHUNG TOÀN SHOP.
  fundChannelId: string | null;
  fundPlatform: ChannelName | null;
  fundSource: FundSourceType | null;
  fundChannelName: ChannelName | null;
  fundShopName: string | null;
  note: string | null;
  expenseDate: string;
  createdAt: string;
  /** Khoản do luật chi phí định kỳ tự ghi (null = nhập tay). */
  recurringId: string | null;
}

/** Chu kỳ của một khoản chi phí định kỳ. */
export type RecurringCadence = "DAILY" | "MONTHLY" | "YEARLY";
/** ACTIVE còn ghi · STOPPED chủ shop dừng · ENDED đã ghi hết tới ngày kết thúc. */
export type RecurringStatus = "ACTIVE" | "STOPPED" | "ENDED";

/** LUẬT chi phí định kỳ — máy tự ghi một khoản chi thường mỗi kỳ (tới hết hôm nay). */
export interface ShopRecurringExpense {
  id: string;
  name: string;
  category: ExpenseCategory;
  type: ExpenseType;
  appliedSku: string | null;
  /** Số tiền MỖI LẦN ghi. */
  amount: number;
  cadence: RecurringCadence;
  /** "yyyy-mm-dd" — ngày ghi đầu tiên. */
  startDay: string;
  /** "yyyy-mm-dd"; null = lặp tới khi bấm Dừng. */
  endDay: string | null;
  status: RecurringStatus;
  fundChannelId: string | null;
  fundPlatform: ChannelName | null;
  fundSource: FundSourceType | null;
  fundChannelName: ChannelName | null;
  fundShopName: string | null;
  note: string | null;
  /** Số khoản luật đã ghi (không tính khoản chủ shop đã xóa tay) + tổng tiền. */
  entryCount: number;
  entryTotal: number;
  /** "yyyy-mm-dd" ngày ghi kế tiếp; null khi luật đã dừng / hết kỳ. */
  nextDay: string | null;
  createdAt: string;
}

// ----- Báo cáo Lời/Lỗ theo SKU -----

/// Ngưỡng hòa vốn an toàn của một SKU (null nếu chưa đủ dữ liệu để tính)
export interface SkuBreakEven {
  unitCogs: number; // giá vốn / sản phẩm
  unitFee: number; // phí sàn & ship / sản phẩm
  avgSellingPrice: number; // giá bán trung bình thực tế
  floorPrice: number; // GIÁ BÁN HÒA VỐN — dưới mức này là lỗ
  maxDiscountPercent: number; // được phép giảm giá tối đa bao nhiêu %
  targetCpa: number; // trần chi phí quảng cáo cho mỗi đơn
  actualCpa: number; // chi phí marketing thực tế đang tiêu mỗi đơn
  isOverspending: boolean; // đang chi Ads vượt ngưỡng ⇒ cảnh báo đỏ
}

export interface SkuPnlRow {
  sku: string;
  productName: string;
  imageUrl: string | null;
  quantitySold: number;
  revenue: number;
  cogs: number;
  allocatedFee: number; // phí sàn + ship phân bổ cho SKU
  marketingCost: number; // chi phí biến đổi gắn riêng SKU
  grossBeforeMarketing: number; // lợi nhuận gộp trước khi trừ marketing
  profit: number;
  margin: number;
  missingCost: boolean; // đã bán nhưng chưa nhập giá vốn
  /**
   * Vì sao mã này lỗ — hai loại cần hai cách chữa khác nhau:
   * ADS  = mặt hàng vẫn có lãi, tiền quảng cáo ăn hết → tắt/tối ưu chiến dịch
   * COST = lỗ ngay trước khi tiêu đồng quảng cáo nào → phải sửa giá nhập/giá bán
   * null = đang có lãi, hoặc chưa nhập giá vốn nên chưa kết luận được
   */
  lossReason: "ADS" | "COST" | null;
  breakEven: SkuBreakEven | null;
}

export interface SkuPnlResponse {
  /** Kỳ vượt 20.000 đơn — backend dừng đọc, số là cận dưới. */
  truncated?: boolean;
  /** Số đơn trong kỳ đang chờ sổ cái tính lại — số có thể lệch nhỏ vài phút. */
  ledgerPending?: number;
  items: SkuPnlRow[];
  summary: {
    skuCount: number;
    skuProfitTotal: number;
    fixedExpense: number;
    shopProfit: number;
    overspendingCount: number; // số SKU đang chi Ads vượt ngưỡng
    urgentCount: number; // số SKU đang lỗ hoặc vượt trần Ads
    missingCostCount: number; // số SKU đã bán nhưng chưa nhập giá vốn
  };
}

export function fetchSkuPnl(range?: DateRange, channel?: ChannelFilterQuery) {
  return apiFetch<SkuPnlResponse>(
    withRange("/api/finance/sku-pnl", range, channel)
  );
}

/** Bộ lọc trạng thái đơn — dùng chung cho các báo cáo lãi/lỗ (P&L). */
export type ReconciliationStatus =
  | "all"
  | "delivered"
  | "shipping"
  | "cancelled"
  | "returning";

/** Hình thức hoàn tiền/trả hàng của một đơn (null = đơn bán bình thường). */
export type PnlReturnType =
  | "REFUND_ONLY" // hoàn tiền 100%, khách giữ hàng
  | "PARTIAL_REFUND" // hoàn tiền một phần, khách giữ hàng
  | "PARTIAL_RETURN" // trả một vài SKU trong đơn nhiều sản phẩm
  | "FULL_RETURN"; // hoàn trả toàn bộ đơn

// ----- Lãi/Lỗ Thực Hiện — chi tiết từng đơn theo sàn -----

/** Một dòng sản phẩm trong đơn (phục vụ cột "Chi tiết sản phẩm"). */
export interface PnlItemLine {
  sku: string;
  name: string;
  variation: string;
  quantity: number;
  price: number;
  /** Giá niêm yết dòng (29/10/2026) — null với đơn cũ. */
  originalPrice?: number | null;
  costPriceAtSale: number;
}

/**
 * "Detail row" GIÀU trường của một đơn — superset dùng chung cho mọi sàn. Mỗi
 * bảng sàn (Shopee/TikTok) tự ánh xạ sang cấu trúc cột đặc thù của mình. Các
 * trường phí là ĐỘ LỚN DƯƠNG (magnitude); giao diện tự thêm dấu trừ.
 */
export interface PnlDetailRow {
  id: string;
  orderCode: string;
  shippingStatus: string;
  isSettled: boolean;
  channelName: ChannelName;
  shopName: string;
  createdAt: string;
  /** Mốc bàn giao ĐVVC (≈ "ngày gửi ĐVVC") — null nếu chưa. */
  shippedAt: string | null;
  customerName: string;
  carrier: Carrier | null;
  items: PnlItemLine[];
  // Doanh thu & trợ giá
  revenueGross: number;
  sellerVoucher: number;
  /** Tiền combo / mua kèm shop chịu (Shopee, sổ v5 02/12/2026) — sàn khác 0. */
  comboDiscount: number;
  /** Số "trên giỏ" chỉ để hiển thị (29/10/2026): null = sàn chưa trả / chưa đọc. */
  tiktokVoucherSeller: number | null;
  shopeeOriginalPrice: number | null;
  shopeeSellerDiscount: number | null;
  shopeeBundleDiscount: number | null;
  /** Doanh thu thực tế = Giá trị đơn hàng (revenueGross) − voucher/xu của Shop. */
  actualRevenue: number;
  platformSubsidy: number;
  // Vận chuyển
  shippingFeeQuoted: number;
  shippingFeeActual: number;
  shippingFeeDiff: number;
  /** Trợ giá VC từ SÀN / do SHOP chịu — bóc tách nội bộ của phí ship. */
  shipSubsidyPlatform: number;
  shipSubsidyShop: number;
  // Phí sàn theo bucket
  feeFixedPayment: number;
  feeService: number;
  /** Phí "dịch vụ PiShip" (bảo hiểm giao hàng Shopee VN) — cột riêng, khác Phí Dịch Vụ. */
  feeSellerProtection: number;
  feeAffiliate: number;
  /** Khấu trừ lúc giải ngân (đã phản ánh trong actualPayout) — chỉ hiển thị. */
  adWalletTopup: number;
  taxWithheld: number;
  // Hoàn tiền / trả hàng — 4 kịch bản
  returnType: PnlReturnType | null;
  /** Tiền trả khách: số thật từ sàn, hoặc tạm tính full khi đơn hoàn chưa chốt. */
  refundedAmount: number;
  /** true = refundedAmount chưa phải số sao kê (sàn báo trên yêu cầu hoàn, hoặc tạm tính). */
  refundEstimated: boolean;
  /** Nguồn số hoàn: sao kê thật / sàn báo (chờ quyết toán) / tạm tính (Lazada) / không có. */
  refundSource: "settled" | "platform" | "estimate" | null;
  /** Giải pháp sàn chốt: hàng về (RETURN_REFUND) hay khách giữ hàng (REFUND_ONLY). */
  returnSolution: "RETURN_REFUND" | "REFUND_ONLY" | null;
  /** Trạng thái yêu cầu hoàn nguyên văn của sàn (REQUESTED/PROCESSING/ACCEPTED…). */
  platformReturnStatus: string | null;
  /** Sàn xác nhận kiện hoàn đã về tay seller → giá vốn đã thu hồi trong Lãi/Lỗ. */
  returnDeliveredAt: string | null;
  /** Đơn "Mẫu miễn phí" của TikTok — chỉ để gắn nhãn; mọi cột tiền vẫn là số sàn trả. Máy chủ cũ không trả. */
  isSampleOrder?: boolean;
  /** Shopee báo hoàn ít hơn mức tối đa (hoàn tiền một phần) — chỉ để đổi nhãn (lib/return-label.ts). Máy chủ cũ không trả. */
  returnRefundAdjusted?: boolean | null;
  returnedQuantity: number;
  totalQuantity: number;
  /** Giá vốn (tại thời điểm bán) của RIÊNG phần hàng bị trả. */
  returnedCostAtSale: number;
  /** Giá vốn đã thu hồi nhờ hàng trả nhập lại kho nguyên vẹn. */
  recoveredCost: number;
  // Hiệu quả — costSnapshot là giá vốn THỰC TÍNH (đã trừ phần thu hồi)
  costSnapshot: number;
  netRevenue: number;
  actualPayout: number;
  /**
   * DOANH THU THỰC TẾ TRÊN SÀN — "Tổng tiền" sàn báo: đã đối soát =
   * actualPayout (đã cấn trừ hết phí/thuế/xu); chưa = số từ API đơn hàng
   * (tạm tính). Cột "Doanh thu trên sàn" + Lợi nhuận (= trường này − giá vốn).
   */
  platformRevenue: number;
  profit: number;
  /** Thuế sàn TMĐT: số THẬT sàn trích khi đã quyết toán / 0 khi chờ đối soát. */
  platformTax: number;
  /** profit − platformTax (thuế bổ sung của kỳ nằm ở summary, không chia dòng). */
  profitAfterTax: number;
  missingCostPrice: boolean;
  /**
   * SAO KÊ QUYẾT TOÁN LAZADA CHI TIẾT — số CÓ DẤU NGUYÊN BẢN từ Finance API
   * (âm = sàn trừ, dương = ghi có). null với đơn sàn khác / chưa đối soát.
   */
  lazada: LazadaSettlementDetail | null;
  /**
   * BẢN KÊ CHI TIẾT TIKTOK — số CÓ DẤU nguyên bản từ Finance API 202501 (đã
   * quyết toán) hoặc Get Unsettled Transactions 202507 (estimated = true: số
   * ước tính của chính sàn). null với đơn sàn khác / chưa có dòng nào.
   */
  tiktok: TiktokSettlementDetail | null;
}

/** Tên cột = tên phí TikTok Shop VN (chốt 16/09/2026); âm = sàn trừ, dương = ghi có. */
export interface TiktokSettlementDetail {
  estimated: boolean;
  estimatedSettlementAt: string | null;
  unsettledReason: string | null;
  adjustmentTypes: string | null;
  // Doanh thu
  grossSales: number; // Giá gốc sản phẩm
  sellerDiscount: number; // Chiết khấu của nhà bán hàng
  refundGross: number; // Doanh thu hoàn trả
  sellerDiscountRefund: number;
  revenueAmount: number; // Tổng phụ sau chiết khấu của nhà bán hàng
  platformDiscount: number; // Chiết khấu nền tảng (sàn chịu)
  customerRefund: number;
  // Phí vận chuyển
  shipActual: number; // Phí vận chuyển thực tế
  shipCustomerPaid: number; // Phí vận chuyển của khách hàng
  shipPlatformDiscount: number; // Chiết khấu phí vận chuyển của nền tảng
  shipSubsidy: number; // Trợ cấp phí vận chuyển
  shipSellerDiscount: number; // Chiết khấu phí vận chuyển của nhà bán hàng
  shipReturn: number; // Phí vận chuyển trả hàng thực tế
  shipOther: number;
  shipReimbursement: number;
  shipRest: number; // Khoản vận chuyển khác (chốt chặn nhóm ship, từ 31/10/2026)
  shippingCost: number; // Phí vận chuyển của nhà bán hàng (ròng)
  // Phí
  feeCommission: number; // Phí hoa hồng nền tảng
  feeTransaction: number; // Phí giao dịch
  feeOrderProcessing: number; // Phí xử lý đơn hàng
  feeSfp: number; // Phí dịch vụ Freeship Xtra
  feeVoucherXtra: number; // Phí dịch vụ Voucher Xtra
  feeFlashSale: number; // Phí dịch vụ Flash Sale
  feeAffiliate: number; // Hoa hồng affiliate
  feeAffiliateAds: number; // Hoa hồng quảng cáo affiliate
  feeAffiliatePartner: number; // Hoa hồng của đối tác liên kết
  feeAffiliatePartnerAds: number; // Hoa hồng quảng cáo cửa hàng của Đối tác liên kết (từ 31/10/2026)
  feeGmvMax: number; // Chi phí GMV Max trừ trong đơn (quảng cáo + voucher)
  feeGmvMaxVoucher: number; // Trong đó: Voucher GMV Max (cột con, không cộng thêm)
  feeBonusCashback: number; // Phí dịch vụ Bonus Cashback (bonus_cashback_service_fee_amount)
  feeShipGuarantee: number; // Phí Bảo đảm phí vận chuyển (shipping_fee_guarantee_service_fee)
  feeOther: number; // Phí khác của nền tảng
  feeTaxAmount: number;
  // Thuế
  taxVat: number; // Thuế GTGT khấu trừ
  taxPit: number; // Thuế TNCN khấu trừ
  taxOther: number;
  // Điều chỉnh & kết quả
  adjustmentAmount: number;
  settlementAmount: number; // Số tiền quyết toán
}

/** Bộ cột sao kê chi tiết Lazada (xem model LazadaOrderSettlement phía backend). */
export interface LazadaSettlementDetail {
  itemRevenue: number;
  // Chi tiết phí vận chuyển
  shipFee: number;
  shipFeeCustomer: number;
  shipDiscountPlatform: number;
  shipDiscountSeller: number;
  shipFeeReturn: number;
  shipFeeAdjustment: number;
  // Phí nền tảng — mỗi khoản một cột, khớp từng dòng sao kê Lazada VN
  feeFixed: number;
  feeOrderProcessing: number;
  feePayment: number;
  feeCommission: number;
  feeShipSeller: number;
  shipSubsidySeller: number;
  feeFreeshipMax: number;
  feeCashbackMax: number;
  feeSponsoredDiscovery: number;
  feeLazadaBonus: number;
  bonusLzdCofund: number;
  feeBuyerReview: number;
  feeLazpick: number;
  feeCampaign: number;
  feeAffiliate: number;
  feeInfrastructure: number;
  feeOther: number;
  subsidyOther: number;
  // Voucher người bán & Thuế
  sellerVoucher: number;
  vatFee: number;
  incomeTaxFee: number;
  // Kết quả
  actualPayout: number;
}

/**
 * Bóc tách THẤT THU do đơn hoàn của kỳ (xem computeReturnLoss backend — chốt
 * 15/09: chỉ số đã có trong dòng Lãi/Lỗ của đơn, không suy diễn):
 * costLoss = giá vốn chưa thu hồi; platformKept = tiền sàn giữ lại (ví âm trên
 * sao kê, gộp phí + ship); refundLoss = hoàn tiền khách giữ hàng (hoàn một
 * phần). total = tổng 3 khoản.
 */
export interface ReturnLossBreakdown {
  total: number;
  costLoss: number;
  platformKept: number;
  refundLoss: number;
}

/** Một điểm ngày trên biểu đồ Lãi/Lỗ & Tỷ lệ hoàn (ngày trống = 0). */
export interface PnlDailyPoint {
  date: string; // YYYY-MM-DD (giờ VN)
  label: string; // dd/MM
  profit: number;
  returnLoss: number;
  orderCount: number;
  returnCount: number;
  returnRatePercent: number;
}

export interface RealizedPnlResponse {
  /** Kỳ vượt 20.000 đơn — backend dừng đọc, số là cận dưới. */
  truncated?: boolean;
  /** Nguồn số: "ledger" = sổ cái đơn (mặc định từ 30/09/2026), "orders" = kéo đơn (đường cũ). */
  /** Số đơn trong kỳ đang chờ sổ cái tính lại — số có thể lệch nhỏ vài phút. */
  ledgerPending?: number;
  /** Con trỏ đọc tiếp sau dòng cuối trang (null = hết) — dùng cho xuất Excel. */
  nextCursor?: string | null;
  rows: PnlDetailRow[];
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  summary: {
    count: number;
    settledCount: number;
    /** Doanh thu thực nhận = Σ netRevenue — ĐÃ trừ tiền hoàn trả khách. */
    totalNetRevenue: number;
    /** Số đơn có hoàn tiền/trả hàng trong tập lọc. */
    returnCount: number;
    /** Tổng tiền hoàn trả khách (số thật + tạm tính) của tập lọc. */
    totalRefunded: number;
    /** Thất thu do đơn hoàn của kỳ — bóc 3 khoản cho dashboard Tổng quan. */
    returnLoss: ReturnLossBreakdown;
    /** Chuỗi ngày liền mạch cho biểu đồ Lãi/Lỗ & Tỷ lệ hoàn theo thời gian. */
    daily: PnlDailyPoint[];
    totalProfit: number;
    /** Tổng thuế sàn TMĐT (thực + ước tính) của toàn bộ đơn khớp lọc. */
    totalPlatformTax: number;
    /** Thuế bổ sung ước tính của kỳ theo cấu hình trang "Thuế bổ sung". */
    additionalTax: number;
    totalProfitAfterTax: number;
    /** Đơn chưa có giá vốn — đang tính với giá vốn 0 đ; số đơn để nhắc nhập. */
    missingCost?: MissingCostSummary;
    taxSettings: {
      calculationBase: TaxCalculationBase;
      platformTaxPercent: number;
      customTaxPercent: number;
    };
    /** { SHOPEE: { count, profit, returnCount, returnLoss }, ... } trên toàn bộ đơn khớp lọc. */
    byPlatform: Record<
      string,
      { count: number; profit: number; returnCount: number; returnLoss: number }
    >;
  };
}

/** Kiểu phần summary của Lãi/Lỗ Thực Hiện — dashboard Tổng quan nhận nguyên khối. */
export type RealizedPnlSummary = RealizedPnlResponse["summary"];

// ===== TỔNG QUAN LỢI NHUẬN — GET /api/finance/realized-pnl/insights (08/11/2026) =====
// Số liệu phân tích của tab đầu trang Lãi/Lỗ: kỳ này so kỳ liền trước, chuỗi
// ngày hai kỳ, theo sàn, top sản phẩm theo lãi, phân bố biên lãi, giờ vàng và
// cầu nối sang Lợi nhuận ròng của Báo cáo dòng tiền. Cùng bộ lọc với bảng.

export interface PnlPeriodTotals {
  count: number;
  settledCount: number;
  /** Doanh thu thực nhận = Σ netRevenue (đã trừ tiền hoàn). */
  netRevenue: number;
  /** Lãi đơn hàng = Σ profitAfterTax — sau phí/thuế sàn, TRƯỚC quảng cáo & chi phí vận hành. */
  profit: number;
  returnCount: number;
  returnLoss: ReturnLossBreakdown;
  lossCount: number;
  /** Σ lãi (âm) của các đơn lỗ. */
  lossAmount: number;
  missingCostCount: number;
}

export interface PnlInsightDaily {
  date: string;
  label: string;
  profit: number;
  netRevenue: number;
  orderCount: number;
  returnLoss: number;
  /** Ngày cùng thứ tự của kỳ trước — null khi không có kỳ trước. */
  prevDate: string | null;
  prevProfit: number | null;
  prevOrderCount: number | null;
}

export interface PnlPlatformInsightBase {
  key: string;
  count: number;
  profit: number;
  netRevenue: number;
  returnCount: number;
  returnLoss: number;
  lossCount: number;
}
export interface PnlPlatformInsight extends PnlPlatformInsightBase {
  prev: PnlPlatformInsightBase | null;
}

export type PnlMarginBucketKey = "loss" | "m0" | "m10" | "m20" | "m30" | "m50" | "none";
export interface PnlMarginBucket {
  key: PnlMarginBucketKey;
  label: string;
  count: number;
  profit: number;
  netRevenue: number;
}

export interface PnlHeatCell {
  /** 1 = Thứ Hai … 7 = Chủ Nhật (giờ VN). */
  dow: number;
  hour: number;
  count: number;
  profit: number;
}

export interface PnlTopProductRow {
  sku: string;
  productName: string;
  imageUrl: string | null;
  orders: number;
  quantity: number;
  returnedQuantity: number;
  revenue: number;
  cost: number;
  profit: number;
  /** Kỳ trước của cùng mã — null = mã không bán kỳ trước ("Mới"). */
  prev: { orders: number; quantity: number; revenue: number; profit: number } | null;
}
export interface PnlTopProducts {
  byProfit: PnlTopProductRow[];
  byLoss: PnlTopProductRow[];
  rising: PnlTopProductRow[];
  falling: PnlTopProductRow[];
  skuCount: number;
}

/** Cầu nối Lãi đơn hàng (thẻ) → Lợi nhuận ròng (Báo cáo dòng tiền) — chỉ khi bộ lọc là "Tất cả". */
export interface PnlProfitBridge {
  orderProfit: number;
  /** Phần lãi của đơn hủy + đơn đang hoàn (Lãi/Lỗ cộng, Dòng tiền không) — thường nhỏ, có thể âm. */
  nonRevenueOrdersProfit: number;
  activeOrderProfit: number;
  /** Quảng cáo sàn trừ vào lợi nhuận — ĐÃ gồm thuế GTGT sàn cộng thêm (adsVat). */
  adsSpend: number;
  /** Trong đó: thuế GTGT quảng cáo (0 khi shop tắt; bản backend cũ không trả). */
  adsVat?: number;
  /** Mức thuế đã áp trong kỳ: "Shopee 8%, TikTok 10%" (bản backend cũ không trả). */
  adsVatRateLabel?: string;
  adsNotes: string[];
  operatingExpense: number;
  operatingIncome: number;
  additionalTax: number;
  netProfit: number;
}

export interface RealizedPnlInsights {
  ledgerPending?: number;
  range: { from: string; to: string } | null;
  previousRange: { from: string; to: string } | null;
  current: PnlPeriodTotals;
  previous: PnlPeriodTotals | null;
  missingCost: MissingCostSummary;
  daily: PnlInsightDaily[];
  byPlatform: PnlPlatformInsight[];
  marginBuckets: PnlMarginBucket[];
  heatmap: PnlHeatCell[];
  topProducts: PnlTopProducts;
  bridge: PnlProfitBridge | null;
}

export function fetchRealizedPnlInsights(params: {
  range?: DateRange;
  channel?: ChannelFilterQuery;
  status?: ReconciliationStatus;
  lossOnly?: boolean;
  settledOnly?: boolean;
  search?: string;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
    ...(params.status && params.status !== "all" ? { status: params.status } : {}),
    ...(params.lossOnly ? { lossOnly: "true" } : {}),
    ...(params.settledOnly ? { settledOnly: "true" } : {}),
    ...(params.search ? { search: params.search } : {}),
  }).toString();
  return apiFetch<RealizedPnlInsights>(
    `/api/finance/realized-pnl/insights${qs ? `?${qs}` : ""}`
  );
}

/**
 * Đọc DÒNG Lãi/Lỗ theo CON TRỎ (mới nhất trước), không kèm tóm tắt — cho xuất
 * Excel: mỗi lượt 100 dòng, lượt nào cũng nhẹ như lượt đầu dù kỳ có bao nhiêu đơn.
 */
export function fetchRealizedPnlRows(params: {
  range?: DateRange;
  channel?: ChannelFilterQuery;
  status?: ReconciliationStatus;
  lossOnly?: boolean;
  settledOnly?: boolean;
  search?: string;
  cursor?: string | null;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
    ...(params.status && params.status !== "all" ? { status: params.status } : {}),
    ...(params.lossOnly ? { lossOnly: "true" } : {}),
    ...(params.settledOnly ? { settledOnly: "true" } : {}),
    ...(params.search ? { search: params.search } : {}),
    ...(params.cursor ? { cursor: params.cursor } : {}),
    rowsOnly: "1",
    pageSize: "100",
  }).toString();
  return apiFetch<{ rows: PnlDetailRow[]; nextCursor: string | null; truncated?: boolean }>(
    `/api/finance/realized-pnl?${qs}`
  );
}

export function fetchRealizedPnl(params: {
  range?: DateRange;
  channel?: ChannelFilterQuery;
  status?: ReconciliationStatus;
  /** Chỉ lấy đơn LỖ (lợi nhuận thực tế < 0). */
  lossOnly?: boolean;
  /** Chỉ lấy đơn sàn ĐÃ ĐỐI SOÁT (isSettled) — chồng được với mọi lọc khác. */
  settledOnly?: boolean;
  /** Tìm theo MÃ ĐƠN (contains, không phân biệt hoa thường). */
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
    ...(params.status && params.status !== "all" ? { status: params.status } : {}),
    ...(params.lossOnly ? { lossOnly: "true" } : {}),
    ...(params.settledOnly ? { settledOnly: "true" } : {}),
    ...(params.search ? { search: params.search } : {}),
    ...(params.page ? { page: String(params.page) } : {}),
    ...(params.pageSize ? { pageSize: String(params.pageSize) } : {}),
  }).toString();
  return apiFetch<RealizedPnlResponse>(
    `/api/finance/realized-pnl${qs ? `?${qs}` : ""}`
  );
}

// ----- Phân bổ dòng tiền theo gian hàng (Cash Flow) -----

/**
 * Một dòng dòng-tiền của MỘT gian hàng. Mọi giá trị là số tiền (VNĐ). Backend
 * trả về đủ mọi gian đã liên kết (kể cả gian chưa phát sinh đơn = toàn 0).
 */
export interface CashFlowRow {
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  /** Gian đã ngắt kết nối — hiển thị thêm 30 ngày (nhãn mờ) rồi backend tự ẩn. */
  disconnected: boolean;
  /** Doanh thu đang giao (tính từ đơn trong app) — bảng không dùng nữa từ 09/10/2026, giữ để đối chiếu. */
  inTransit: number;
  /** Doanh thu chờ đối soát (tính từ đơn trong app) — bảng không dùng nữa từ 09/10/2026, giữ để đối chiếu. */
  pendingSettle: number;
  /** "Chưa thanh toán": tiền sàn sẽ trả cho shop của mọi đơn sàn chưa chi (đã
   *  trừ phí). PLATFORM = sàn tự công bố (Shopee/TikTok); ORDERS = tính từ đơn
   *  (Lazada không có API); null = chưa sync được / Offline → hiện "—". */
  pendingIncome: number | null;
  pendingIncomeSource: "PLATFORM" | "ORDERS" | null;
  /** Mốc sàn báo số Chưa thanh toán (ISO) — chỉ khi nguồn PLATFORM. */
  pendingIncomeSyncedAt: string | null;
  /** Số SÀN TỰ CÔNG BỐ nguyên bản (Shopee: ô "Chưa thanh toán" Seller Center). Từ 27/12/2026 pendingIncome
   *  của gian Shopee có thể = số này + codInTransit. Máy chủ bản cũ không trả trường này. */
  pendingIncomePlatform?: number | null;
  /** Shopee: tiền dự kiến của đơn trả tiền khi nhận hàng còn trên đường (sàn chưa thu nên chưa tính vào số sàn),
   *  ĐÃ cộng vào pendingIncome. null / thiếu = không cộng. */
  codInTransit?: number | null;
  codInTransitCount?: number | null;
  /** Số dư Ví sàn THẬT (Shopee: API ví; Lazada: sao kê đã chốt chưa chi;
   *  TikTok: đợt chi tiền đang xử lý). null = sàn không có ví / chưa sync
   *  được — hiển thị "—", không phải 0. */
  walletBalance: number | null;
  /** Mốc đồng bộ số dư ví (ISO) — Shopee + TikTok; null với các sàn còn lại. */
  walletSyncedAt: string | null;
  /** TikTok: lần chủ shop đối chiếu số dư với Seller Center (ISO); null = chưa
   *  đối chiếu (số dư là ước đoán "ví cạn tại đáy", có thể lệch phần lẻ). */
  walletReconciledAt?: string | null;
  /** Tiền đã về ngân hàng trong 30 ngày gần nhất. */
  withdrawn30d: number;
  /** Tổng doanh thu DỰ KIẾN = chưa thanh toán + ví sàn (tiền còn nằm ngoài
   *  ngân hàng, sẽ về tay chủ shop). */
  totalExpected: number;
}

export interface CashFlowResponse {
  rows: CashFlowRow[];
  /** Số đơn của shop đang chờ sổ cái tính lại. */
  ledgerPending?: number;
}

export function fetchCashFlow() {
  return apiFetch<CashFlowResponse>("/api/finance/cash-flow");
}

/**
 * Kéo số dư ví/kỳ chi tiền mới nhất từ sàn (Shopee + Lazada + TikTok) trước khi GET lại bảng.
 * `auto: true` = lượt tự động khi mở bảng: backend bỏ qua gian vừa đồng bộ trong 10 phút
 * (`skipped`). Không truyền = người dùng bấm "Làm mới": kéo đủ mọi gian.
 */
export function refreshCashFlow(opts: { auto?: boolean } = {}) {
  return apiFetch<{ synced: number; skipped?: number; errors: string[] }>(
    `/api/finance/cash-flow/refresh${opts.auto ? "?auto=1" : ""}`,
    { method: "POST" }
  );
}

/** Đối chiếu số dư ví TikTok: nhập "Số tiền rút khả dụng" trên Seller Center một lần. */
export function reconcileTiktokWallet(data: { channelId: string; platformBalance: number }) {
  return apiFetch<{ walletBalance: number; openingBalance: number; rawSum: number }>(
    "/api/finance/cash-flow/reconcile",
    { method: "POST", body: JSON.stringify(data) }
  );
}

// ----- Rút ví sàn → ngân hàng (WalletWithdrawal) -----

/** Kế toán xác nhận đã rút ví thủ công. */
export function createWithdrawal(data: {
  channelId: string;
  amount: number;
  transactionTime?: string;
  note?: string;
}) {
  return apiFetch<{ id: string; amount: number }>("/api/finance/withdrawals", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export interface AnalyticsResponse {
  /** Kỳ vượt 20.000 đơn — backend dừng đọc, số là cận dưới. */
  truncated?: boolean;
  /** Nguồn số: "ledger" = sổ cái đơn (mặc định từ 30/09/2026), "orders" = kéo đơn (đường cũ). */
  /** Số đơn trong khoảng trang đọc đang chờ sổ cái tính lại — số có thể lệch nhỏ vài phút. */
  ledgerPending?: number;
  /** Số đơn phát sinh trong kỳ đang tính doanh thu (không gồm đơn hủy). */
  activeOrderCount: number;
  /** Số MÓN bán ra = Σ quantity dòng hàng trên cùng rổ activeOrderCount. */
  itemQuantity: number;
  totalRevenue: number;
  totalCost: number;
  /**
   * TOÀN BỘ sàn khấu trừ trên đơn của kỳ (phí + thuế + voucher/xu + chênh
   * lệch VC − trợ giá) = Σ (Giá trị đơn − "Tổng tiền" sàn báo). Vắng với SALES.
   */
  totalPlatformFee: number;
  /** Riêng THUẾ SÀN (TNCN + VAT thu hộ) đã nằm trong totalPlatformFee. */
  totalPlatformTax: number;
  /**
   * Bóc tách totalPlatformFee theo ĐÚNG các dòng khấu trừ của Báo cáo dòng
   * tiền (thẻ Tổng giá trị SP). `other` = phần dư chưa rơi vào bucket nào
   * (lệch đối soát, đã cấn trợ giá sàn) — Σ tất cả = totalPlatformFee.
   */
  platformFeeBreakdown: {
    service: number; // phí cố định + thanh toán + dịch vụ + PiShip
    affiliate: number; // hoa hồng tiếp thị liên kết
    tax: number; // thuế sàn TMĐT (GTGT + TNCN thu hộ)
    voucher: number; // voucher/xu trợ giá do shop chịu
    shippingDiff: number; // chênh lệch phí vận chuyển
    adWallet: number; // sàn giữ tiền đơn nạp ví quảng cáo
    refund: number; // tiền hoàn trả khách (đơn hoàn còn tính doanh thu)
    other: number; // khấu trừ khác/lệch đối soát
  };
  grossProfit: number;
  totalOperatingExpense: number;
  /** Chi phí vận hành BIẾN ĐỔI ngoài quảng cáo (bao bì, phí hoàn…). */
  operatingVariableExpense: number;
  /** Chi phí vận hành CỐ ĐỊNH ngoài quảng cáo (thuê kho, lương, phần mềm…). */
  operatingFixedExpense: number;
  /**
   * Thất thu hàng mất/hỏng (13/11/2026): giá vốn hàng hoàn kho đã báo hỏng.
   * `damagedLossInCost` = phần đã nằm trong totalCost; phần còn lại
   * (damagedLoss − damagedLossInCost) đã nằm trong totalOperatingExpense.
   */
  damagedLoss?: number;
  damagedLossInCost?: number;
  /**
   * Lợi nhuận ròng = LN gộp − phí sàn − chi phí vận hành − LN đơn thiếu vốn
   * + thu vận hành khác − thuế bổ sung dự phòng — CÙNG đẳng thức với thẻ
   * "Lợi nhuận ròng tạm tính" của Báo cáo dòng tiền (backend lib/net-profit.ts).
   */
  netProfit: number;
  /** Thu vận hành khác nhập tay (đền bù, thưởng…) — bậc CỘNG của thác nước. */
  operatingIncome?: number;
  /** Thuế bổ sung dự phòng theo cấu hình shop — bậc TRỪ cuối thác nước. */
  additionalTax?: number;
  /** Quảng cáo sàn tự đồng bộ — ĐÃ nằm trong totalOperatingExpense và nhóm ADS. */
  platformAdsSpend?: number;
  /** Trong platformAdsSpend: thuế GTGT sàn cộng thêm trên tiền quảng cáo (0 khi shop tắt). */
  platformAdsVat?: number;
  /** Đơn chưa có giá vốn — đang tính với giá vốn 0 đ; số đơn để nhắc nhập. */
  missingCost?: MissingCostSummary;
  expensesByCategory: { category: ExpenseCategory | string; amount: number }[];
  /** `cost` (giá vốn + chi phí vận hành trong ngày) vắng mặt với SALES. */
  revenueByDay: {
    date: string;
    label: string;
    revenue: number;
    /** Số đơn trong ngày — MỌI trạng thái, khớp thẻ "Đơn hàng". */
    orders: number;
    cost?: number;
  }[];
  /**
   * TREND 14 NGÀY liền trước tính đến ngày cuối kỳ lọc — nguồn cho sparkline
   * chìm dưới 4 thẻ KPI (xem "Hôm nay" vẫn có đường sóng). `cost` vắng với
   * SALES; lợi nhuận/ngày = revenue − cost (Σ = netProfit cùng công thức).
   */
  trend: {
    date: string;
    label: string;
    revenue: number;
    orders: number;
    cost?: number;
  }[];
  ordersByChannel: {
    channelId: string;
    channelName: ChannelName | string;
    shopName: string;
    count: number;
    revenue: number;
    /**
     * NGUỒN BÁN (19/12/2026, lib/sales-source.ts): phần của đơn có phí tiếp thị liên kết và của đơn chờ quyết toán
     * trong count / revenue ở trên; shop tự bán = phần còn lại. Chỉ có khi tài khoản xem được tài chính và máy chủ
     * đã lên bản có thẻ "Doanh số theo nguồn".
     */
    /** Σ lãi đơn hàng của dòng (sau giá vốn + phí sàn, CHƯA trừ quảng cáo và chi phí vận hành — cùng số với Lãi/Lỗ thực hiện). */
    profit?: number;
    affiliateCount?: number;
    affiliateRevenue?: number;
    affiliateFee?: number;
    affiliateProfit?: number;
    pendingCount?: number;
    pendingRevenue?: number;
    pendingProfit?: number;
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
    /** Hàng hoàn CHƯA xử lý xong (chờ nhận / chờ khiếu nại). */
    RETURNING: number;
  };
  /** Số liệu kỳ trước liền kề (cùng độ dài) để tính tăng/giảm. null khi không lọc ngày. */
  /** activeOrderCount = rổ đơn PHÁT SINH kỳ trước (khớp thẻ Đơn hàng — so
   *  cùng rổ mới ra % thật); orderCount mọi trạng thái giữ cho tương thích. */
  previous: { totalRevenue: number; orderCount: number; activeOrderCount: number } | null;
  /** Đang lọc 1 gian hàng ⇒ chi phí vận hành vẫn là của TOÀN SHOP. */
  operatingExpenseIsShopWide: boolean;
}

export interface DashboardSummary {
  productCount: number;
  orderCount: number;
  channelCount: number;
  totalRevenue: string | number;
}

// ----- Auth -----

/** Đăng nhập bằng TÊN ĐĂNG NHẬP hoặc EMAIL (backend tự phân biệt theo "@"). */
export function login(identifier: string, password: string) {
  return apiFetch<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ identifier, password }),
  });
}

export function register(data: {
  email: string;
  password: string;
  fullName: string;
  /** Bỏ trống → backend tự sinh từ email. */
  username?: string;
  /** ISO alpha-2, mặc định "VN". */
  country?: string;
  /** Số trong nước ("0912345678" hoặc "912345678") — backend chuẩn hoá E.164. */
  phoneNumber?: string;
  /** Mức chi quảng cáo sàn/tháng khách tự chọn (lib/ad-spend-band.ts) — sai/thiếu backend bỏ qua. */
  adSpendBand?: string;
  /** Mã giới thiệu Affiliate (?ref= trên link) — sai/thiếu không chặn đăng ký. */
  referralCode?: string;
  /** Đã tick đồng ý Điều khoản dịch vụ + Chính sách bảo mật — backend từ chối nếu không true. */
  acceptTerms: true;
  /** "packing" = đăng ký từ trang Hubsell Packing → tài khoản chỉ quay video đóng hàng (gói PACKING, không nối gian). */
  product?: "packing";
}) {
  return apiFetch<AuthResponse>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** Gửi link đặt lại mật khẩu qua email. Response luôn generic (chống dò email). */
export function forgotPassword(email: string) {
  return apiFetch<{ message: string }>("/api/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

/** Đặt mật khẩu mới bằng token trong link email (hạn 30 phút, dùng 1 lần). */
export function resetPassword(token: string, newPassword: string) {
  return apiFetch<{ ok: boolean; message: string }>("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ token, newPassword }),
  });
}

/**
 * URL bắt đầu luồng đăng nhập Google (redirect cả trang sang backend).
 * entry="register" khi bấm từ form Tạo tài khoản đã tick đồng ý điều khoản —
 * backend ghi nguồn đồng ý tương ứng cho tài khoản mới.
 */
export function googleAuthUrl(entry: "login" | "register" = "login", product?: "packing"): string {
  // product chỉ có nghĩa khi Google tạo tài khoản MỚI; tài khoản đã có thì máy chủ chỉ đăng nhập, không đổi gói.
  return `${API_URL}/api/auth/google?entry=${entry}${product ? `&product=${product}` : ""}`;
}

/**
 * Người dùng TỰ đổi mật khẩu của chính mình (phải xác nhận mật khẩu hiện tại).
 * Tài khoản Google chưa có mật khẩu (hasPassword=false) thì bỏ currentPassword
 * — backend coi là ĐẶT mật khẩu lần đầu.
 */
export function changePassword(data: {
  currentPassword?: string;
  newPassword: string;
}) {
  return apiFetch<{ ok: boolean }>("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/**
 * Đặt/gỡ ảnh đại diện của CHÍNH người đang đăng nhập (nhân viên cũng dùng
 * được). `avatar` là data URL base64 đã thu nhỏ ~256px; null = gỡ ảnh.
 * Trả về user mới để cập nhật localStorage + state ngay, khỏi gọi lại /me.
 */
export function updateAvatar(avatar: string | null) {
  return apiFetch<{ user: AuthUser }>("/api/auth/me/avatar", {
    method: "PUT",
    body: JSON.stringify({ avatar }),
  });
}

/**
 * Cập nhật SĐT liên hệ của CHÍNH người đang đăng nhập. `phoneNumber` là số
 * trong nước (chỉ chữ số), backend ghép mã vùng theo `country` và lưu E.164.
 * Trả về user mới để cập nhật localStorage + state ngay, khỏi gọi lại /me.
 */
export function updateContact(data: { country: string; phoneNumber: string }) {
  return apiFetch<{ user: AuthUser }>("/api/auth/me/contact", {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

/**
 * Báo cho AppShell biết user vừa đổi (SĐT, ảnh…) từ một trang con — shell giữ
 * state `user` riêng nên chỉ setStoredUser thì header/dải nhắc chưa cập nhật.
 */
export function notifyUserChanged(user: AuthUser) {
  setStoredUser(user);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<AuthUser>("hubsell:user-changed", { detail: user }));
  }
}

export function fetchMe() {
  return apiFetch<{
    user: AuthUser & { createdAt: string };
    hasChannels: boolean;
    /** Shop có ít nhất một gian SÀN (không tính gian "Cửa hàng" của Bán tại quầy). */
    hasMarketplaceChannel: boolean;
    /**
     * Shop đăng ký từ mốc "khách mới" (04/12/2026) → màn chào cho CHỌN Bán trên sàn / Bán tại cửa hàng. Shop cũ và
     * máy chủ bản cũ (không trả trường này) → màn "Liên kết gian hàng ngay" như trước.
     */
    onboardingChoice?: boolean;
  }>("/api/auth/me");
}

// ----- Quản lý nhân viên (chỉ Admin) -----

export interface StaffMember {
  id: string;
  /** Luôn null với nhân viên mô hình mới (kiểu cũ tạo bằng email đã xóa 10/08). */
  email: string | null;
  /** Tên đăng nhập nhân viên (nửa phải của "chủ/nhânviên"). */
  staffUsername: string | null;
  /** Chuỗi gõ vào ô đăng nhập: "chủ/nhânviên". */
  loginName: string | null;
  fullName: string;
  role: Role;
  /** Cây quyền — mảng khóa lá của permission-registry. */
  permissions: string[];
  createdAt: string;
  /**
   * PHẠM VI GIAN HÀNG — id các gian được phân công (StaffChannel). Rỗng = chưa
   * gán gian nào → nhân viên chưa thấy đơn/dữ liệu nào (default-deny).
   */
  allowedChannelIds: string[];
}

export function fetchStaff() {
  return apiFetch<{ ownerUsername: string | null; staff: StaffMember[] }>(
    "/api/staff"
  );
}

/** Tạo tài khoản nhân viên "chủ/nhânviên" — KHÔNG cần email. */
export function createStaff(data: {
  staffUsername: string;
  password: string;
  fullName: string;
  permissions: string[];
  channelIds: string[];
}) {
  return apiFetch<StaffMember>("/api/staff", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/**
 * Cập nhật nhân viên: họ tên / cây quyền / phạm vi gian hàng — trường vắng mặt
 * giữ nguyên (mảng RỖNG = thu hồi hết).
 */
export function updateStaff(
  staffId: string,
  data: { fullName?: string; permissions?: string[]; channelIds?: string[] }
) {
  return apiFetch<StaffMember>(`/api/staff/${staffId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

/** Chủ shop cấp lại mật khẩu cho nhân viên (nhân viên không có email để tự reset). */
export function resetStaffPassword(staffId: string, password: string) {
  return apiFetch<{ ok: boolean }>(`/api/staff/${staffId}/reset-password`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export function deleteStaff(staffId: string) {
  return apiFetch<{ ok: boolean }>(`/api/staff/${staffId}`, {
    method: "DELETE",
  });
}

// ----- Dashboard -----

export function fetchDashboardSummary() {
  return apiFetch<DashboardSummary>("/api/dashboard/summary");
}
// ----- Đồng bộ tồn kho tự động (Inventory Sync) -----

/** Cảnh báo lệch tồn CHƯA xử lý (mới nhất trước). */
export function fetchSyncAlerts() {
  return apiFetch<InventorySyncAlert[]>("/api/inventory/sync-alerts");
}

/** TỔNG số cảnh báo lệch tồn chưa xử lý — danh sách chỉ trả 100 dòng mới nhất. */
export function fetchSyncAlertCount() {
  return apiFetch<{ total: number }>("/api/inventory/sync-alerts/count");
}

/** Đánh dấu một cảnh báo lệch tồn là đã xử lý tay xong. */
export function resolveSyncAlert(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/inventory/sync-alerts/${id}/resolve`, {
    method: "PATCH",
  });
}

/** "Đã xử lý tất cả" — đóng mọi cảnh báo lệch tồn đang mở trong phạm vi gian được phép. */
export function resolveAllSyncAlerts() {
  return apiFetch<{ resolved: number }>("/api/inventory/sync-alerts/resolve-all", {
    method: "PATCH",
  });
}

// ----- Cấu hình Đồng bộ tồn kho đa sàn — THEO TỪNG GIAN (dialog hub Hàng hóa) -----

/** Cách gieo tồn ban đầu khi nối SKU sàn vào SKU kho tồn 0. */
export type InitialStockMode = "SUM" | "MAX" | "NONE";

/** Một gian Shopee/Lazada/TikTok đang hoạt động + trạng thái đồng bộ tồn của nó. */
export interface SyncChannel {
  id: string;
  channelName: ChannelName;
  shopName: string;
  connected: boolean;
  /**
   * Gian TikTok ủy quyền TRƯỚC khi app Hubsell có quyền sửa tồn (12/10/2026):
   * bật xong sàn vẫn từ chối đẩy tồn cho tới khi chủ shop Kết nối lại gian.
   * Backend cũ không trả → undefined = không nhắc.
   */
  needsReauth?: boolean;
  stockSyncEnabled: boolean;
  stockSyncEnabledAt: string | null;
  /** Số SKU sàn của gian đã nối về kho (số dòng sẽ được đẩy). */
  linkedCount: number;
  lastReconcileAt: string | null;
  lastReconcileMismatch: number | null;
}

export interface SyncSettings {
  channels: SyncChannel[];
  enabledCount: number;
  safetyStockDefault: number;
  initialStockMode: InitialStockMode;
  /** Ngưỡng cảnh báo sắp hết hàng mặc định toàn shop — 0 = tắt. */
  lowStockDefault: number;
  stockModel?: StockModel;
  restockOnReturn?: RestockOnReturn;
  updatedAt: string | null;
  /** Số job đang chờ trong hàng đợi đẩy tồn — vẽ tiến độ sau khi sync tay. */
  pendingJobs: number;
}

export function fetchSyncSettings() {
  return apiFetch<SyncSettings>("/api/inventory/sync-settings");
}

/** Lưu tồn an toàn mặc định / cách gieo tồn; đổi tồn an toàn thì backend xếp
 *  job đẩy lại cho các gian đang bật — `queued` là số job đã xếp. */
export function updateSyncSettings(data: {
  safetyStockDefault?: number;
  initialStockMode?: InitialStockMode;
  lowStockDefault?: number;
  /** Đơn hủy sau khi hàng rời kho: cộng lại tồn khi sàn báo hủy hay khi kho nhận kiện (chỉ chủ shop). */
  restockOnReturn?: RestockOnReturn;
}) {
  return apiFetch<{
    safetyStockDefault: number;
    initialStockMode: InitialStockMode;
    lowStockDefault: number;
    stockModel?: StockModel;
    restockOnReturn?: RestockOnReturn;
    queued: number;
  }>("/api/inventory/sync-settings", {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

/** Một dòng của màn so sánh trước khi bật đồng bộ một gian. */
export interface SyncPreviewItem {
  channelSku: string;
  channelProductName: string;
  skuCode: string;
  productName: string;
  quantityInStock: number;
  holdQuantity: number;
  safetyStock: number;
  /** Số Hubsell sẽ đẩy ("có thể bán"). */
  hubsell: number;
  /** Số đang có trên sàn (vừa đọc lại) — null = sàn không trả. */
  onChannel: number | null;
  /** up = Hubsell cao hơn sàn; down = Hubsell thấp hơn (nguy hiểm nếu về 0). */
  state: "match" | "up" | "down" | "unknown";
  pending: boolean;
}

export interface SyncPreview {
  channel: { id: string; channelName: ChannelName; shopName: string };
  /** false = không đọc được sàn lúc này, số sàn là số cũ trong DB. */
  refreshed: boolean;
  refreshError: string | null;
  safetyStockDefault: number;
  summary: {
    total: number;
    match: number;
    up: number;
    down: number;
    unknown: number;
    /** SKU sẽ bị đẩy về 0 dù sàn còn hàng — kho Hubsell chưa nhập tồn. */
    willZero: number;
    unlinked: number;
  };
  items: SyncPreviewItem[];
  truncated: boolean;
}

/** Màn so sánh: đọc tồn thật từ sàn rồi đặt cạnh số Hubsell sẽ đẩy (không ghi gì). */
export function previewChannelSync(channelId: string) {
  return apiFetch<SyncPreview>(`/api/inventory/sync-channels/${channelId}/preview`, {
    method: "POST",
  });
}

/** Bật/tắt đồng bộ tồn cho MỘT gian; bật thì backend đẩy toàn bộ SKU đã nối của gian. */
export function setChannelSyncEnabled(channelId: string, enabled: boolean) {
  return apiFetch<{ id: string; stockSyncEnabled: boolean; queued: number }>(
    `/api/inventory/sync-channels/${channelId}`,
    { method: "PUT", body: JSON.stringify({ enabled }) }
  );
}

/** "Đối soát ngay" một gian: đọc tồn sàn, SKU lệch thì xếp đẩy lại (gian đang bật). */
export function reconcileChannelSync(channelId: string) {
  return apiFetch<{
    scanned: number;
    mismatched: number;
    queued: number;
    samples: { channelSku: string; hubsell: number; onChannel: number }[];
  }>(`/api/inventory/sync-channels/${channelId}/reconcile`, { method: "POST" });
}

/** Nút [Sync ngay toàn bộ] — đẩy lại tồn mọi SKU đã liên kết lên các gian ĐANG BẬT (28/09: gian tắt không đè). */
export function syncAllStock() {
  return apiFetch<{ queued: number; enabledChannels: number }>("/api/inventory/sync-all", {
    method: "POST",
  });
}

/** Số job còn chờ trong hàng đợi đẩy tồn (poll nhẹ mỗi vài giây). */
export function fetchSyncPending() {
  return apiFetch<{ pending: number }>("/api/inventory/sync-pending");
}

/** Nhật ký các lượt đẩy tồn kho lên sàn (đối soát). */
export function fetchSyncLogs(limit = 50) {
  return apiFetch<InventorySyncLog[]>(`/api/inventory/sync-logs?limit=${limit}`);
}

/**
 * Nút [Cập nhật tồn] trên thẻ cảnh báo Trung tâm điều hành: đè trực tiếp tồn
 * khả dụng chuẩn từ Hubsell lên sàn cho SKU của cảnh báo; thành công thì backend
 * tự đóng cảnh báo + ghi nhật ký vận hành.
 */
export function forceSyncStockAlert(alertId: string) {
  return apiFetch<{ ok: boolean; pushed: number; applied: number }>(
    `/api/inventory/sync-alerts/${alertId}/force-sync`,
    { method: "POST" }
  );
}

// ----- Sản phẩm -----

export function fetchProducts(params: {
  page?: number;
  pageSize?: number;
  search?: string;
  /** Mặc định backend = "active" (chỉ SKU đang bán). */
  status?: ProductStatusFilter;
  /** Chỉ SKU đang có hàng tại vị trí này (kể cả kệ / tầng bên trong). */
  locationId?: string;
  /** "grouped" = phân trang theo NHÓM cha–con (bảng Hàng hóa); mặc định phẳng theo SKU. */
  view?: "grouped";
  /** "out" = chỉ SKU hết hàng (tồn ≤ 0). */
  stock?: "out";
  /** Kèm số Chờ giao từng mã (thêm một câu SQL — chỉ bảng Tổng kho xin). */
  awaiting?: boolean;
  /** Chỉ với view "grouped": từ khóa chọn MẪU hàng, dòng trả về là mọi phân loại của mẫu (hộp Nối kho). */
  wholeGroups?: boolean;
}) {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  if (params.locationId) qs.set("locationId", params.locationId);
  if (params.view) qs.set("view", params.view);
  if (params.stock) qs.set("stock", params.stock);
  if (params.awaiting) qs.set("awaiting", "1");
  if (params.wholeGroups) qs.set("wholeGroups", "1");
  return apiFetch<ProductListResponse>(`/api/products?${qs.toString()}`);
}

/** Đổi mã vạch quản lý của một SKU kho; chuỗi rỗng = nhờ máy sinh mã 13 số mới. */
export function updateProductBarcode(productId: string, barcode: string) {
  return apiFetch<Product>(`/api/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify({ barcode }),
  });
}

/** Ngừng kinh doanh / bán lại một SKU (chỉ chủ shop). */
export function setProductActive(productId: string, isActive: boolean) {
  return apiFetch<Product>(`/api/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify({ isActive }),
  });
}

/**
 * Xóa cứng SKU — backend chỉ cho khi chưa có đơn / liên kết sàn / hàng mẫu và
 * tồn = 0; ngược lại 409 kèm lý do (ApiError.message) để chỉ sang Ngừng kinh doanh.
 */
/** Hàng loạt: ngừng kinh doanh / bán lại / xóa (xóa bỏ qua SKU đã dính, trả lý do). */
export function bulkProducts(data: {
  action: "deactivate" | "activate" | "delete";
  ids: string[];
}) {
  return apiFetch<{
    action: string;
    affected: number;
    skipped: { id: string; skuCode: string; reason: string }[];
  }>("/api/products/bulk", { method: "POST", body: JSON.stringify(data) });
}

/**
 * Cài nhanh cho NHIỀU SKU đã tích: ngưỡng cảnh báo sắp hết và/hoặc tồn an toàn (≤ 500 SKU mỗi lần).
 * Trường không gửi = giữ nguyên; null = về mặc định toàn shop. `pushed` = số SKU có tồn an toàn
 * thật sự đổi nên được đẩy lại lên sàn.
 */
export function bulkProductStockSettings(data: {
  ids: string[];
  lowStockThreshold?: number | null;
  safetyStock?: number | null;
}) {
  return apiFetch<{ action: string; affected: number; pushed: number }>("/api/products/bulk", {
    method: "POST",
    body: JSON.stringify({ action: "stockSettings", ...data }),
  });
}

export function deleteProduct(productId: string) {
  return apiFetch<{ ok: true; id: string; skuCode: string }>(`/api/products/${productId}`, {
    method: "DELETE",
  });
}

// ----- Sửa sản phẩm kho theo MẪU + thêm phân loại (18/11/2026, hộp "Sửa sản phẩm" ở Tổng kho) -----

/** Một phân loại (một SKU kho) của mẫu đang sửa. */
export interface ProductGroupVariant {
  id: string;
  skuCode: string;
  barcode: string | null;
  /** null = sản phẩm đơn chưa có phân loại. */
  variantName: string | null;
  sellingPrice: number;
  /** Vắng mặt khi người đang xem không được biết giá vốn. */
  costPrice?: number;
  quantityInStock: number;
  isActive: boolean;
  imageUrl: string | null;
  /** Số SKU sàn đang nối vào dòng này. */
  linkedChannels: number;
  /** Trong số đó, bao nhiêu SKU sàn đang có giá vốn RIÊNG của gian. */
  ownCostChannels: number;
  /**
   * Các SKU sàn có giá riêng đó (27/11/2026): đổi giá vốn ở kho thì SKU sàn đã nối theo giá mới; giá riêng nào
   * lệch cả giá kho cũ lẫn mới thì hộp sửa hỏi lại. Rỗng với người không thấy tài chính.
   */
  ownCosts: { shopName: string; channelName: ChannelName; label: string; costPrice: number }[];
}

export interface ProductGroupDetail {
  /** Dòng đã bấm Sửa. */
  anchorId: string;
  productName: string;
  imageUrl: string | null;
  variants: ProductGroupVariant[];
  costPriceHidden: boolean;
  /** Số phân loại thêm tối đa trong một lần lưu. */
  addMax: number;
}

/** Trường vắng = giữ nguyên; dòng không gửi = giữ nguyên (vẫn đổi tên theo mẫu). */
export interface ProductGroupSavePayload {
  productName: string;
  variants: { id: string; skuCode?: string; variantName?: string; sellingPrice?: number; costPrice?: number }[];
  added: { skuCode: string; variantName: string; sellingPrice: number; costPrice?: number; stock?: number }[];
  /** SKU sàn đã nối có giá riêng lệch giá kho: "follow" = theo giá mới, "keep" = giữ giá riêng (vắng = giữ). */
  ownCost?: "follow" | "keep";
}

/** Một nhóm SKU trong hộp Thống kê Tổng kho: số SKU, tổng tồn (tồn âm tính 0), giá trị tồn theo giá vốn. */
export interface InventoryStatsBucket {
  skus: number;
  quantity: number;
  /** Vắng mặt khi người đang xem không được biết giá vốn. */
  value?: number;
}

/** Thống kê cả Tổng kho — cùng định nghĩa với bảng (sản phẩm = mẫu hàng, hết hàng = tồn ≤ 0, giá trị = tồn × giá vốn). */
export interface InventoryStats {
  products: number;
  inStock: InventoryStatsBucket;
  outOfStock: InventoryStatsBucket;
  inactive: InventoryStatsBucket;
  total: InventoryStatsBucket;
  /** SKU đang âm tồn (bán vượt) — tính 0 trong tổng. */
  negativeSkus: number;
  /** SKU còn hàng nhưng chưa nhập giá vốn + số lượng của chúng — chưa nằm trong giá trị tồn. */
  noCostSkus?: number;
  noCostQuantity?: number;
  costPriceHidden: boolean;
  /** ON_HAND: số lượng và giá trị tính trên hàng trong kho (gồm hàng đang giữ cho đơn). */
  stockModel?: StockModel;
}

export function fetchInventoryStats() {
  return apiFetch<InventoryStats>("/api/products/stats");
}

/** Mọi phân loại của mẫu chứa SKU này (sản phẩm đơn = chính nó). */
export function fetchProductGroup(productId: string) {
  return apiFetch<ProductGroupDetail>(`/api/products/${productId}/group`);
}

/**
 * Lưu trọn gói: tên mẫu, phân loại / mã SKU / giá bán / giá vốn từng dòng, phân loại mới. Lỗi luật →
 * ApiError.message. `backfilledOrderLines` = số dòng đơn cũ chưa có giá vốn vừa nhận giá mới;
 * `followedSkus` / `keptOwnSkus` = số SKU sàn đã nối vừa theo giá kho mới / còn giữ giá riêng.
 */
export function saveProductGroup(productId: string, payload: ProductGroupSavePayload) {
  return apiFetch<ProductGroupDetail & { backfilledOrderLines: number; followedSkus: number; keptOwnSkus: number }>(`/api/products/${productId}/group`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export interface ImportResult {
  created: number;
  updated: number;
  totalImported: number;
  skipped: number;
  errors: { row: number; message: string }[];
  /** Cột "Tồn kho" của tệp đã được hiểu là hàng trong kho (ON_HAND) hay sổ tồn bán (SELLABLE). */
  stockColumn?: "ON_HAND" | "SELLABLE";
  /** Shop cách ON_HAND nhập một tệp xuất từ bản cũ (có cột Chờ giao) → đọc theo nghĩa cũ. */
  legacyFile?: boolean;
}

// Nhập sản phẩm từ file Excel (multipart/form-data — không dùng apiFetch vì
// apiFetch luôn gắn Content-Type: application/json).
export async function importProductsExcel(file: File): Promise<ImportResult> {
  const token = getToken();
  const form = new FormData();
  form.append("file", file);

  const res = await fetch(`${API_URL}/api/products/import`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.json();
}


// ----- Đơn hàng -----

export function fetchOrders(params: {
  page?: number;
  pageSize?: number;
  shippingStatus?: string;
  channel?: ChannelFilterQuery;
  carrier?: string;
  search?: string;
  /** Bộ lọc con của tab "Đã xử lý": "no" chưa in · "yes" đã in chưa đóng gói · "packed" đã đóng gói */
  printed?: "yes" | "no" | "packed";
  /** Loại đơn theo độ khó đóng gói: 1 dòng hàng hay nhiều dòng */
  orderType?: "single" | "multi";
  /** "yes" = đơn có hàng đặt trước, "no" = hàng thường (18/12/2026) */
  preOrder?: "yes" | "no";
  /** Lọc theo tình trạng hàng hoàn (dùng trong tab Hủy / Hoàn) */
  returnStatus?: ReturnStatus;
  /** Chỉ đơn khách đang xin hủy chờ shop quyết */
  cancelRequested?: boolean;
  /** Thứ tự bảng (= thứ tự in) — máy chủ chỉ nhận ở tab Chờ xử lý / Đã xử lý; bỏ trống = mới nhất trước */
  sort?: "oldest" | "sku";
}) {
  const qs = new URLSearchParams(channelFilterToQuery(params.channel));
  if (params.cancelRequested) qs.set("cancelRequested", "1");
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params.shippingStatus) qs.set("shippingStatus", params.shippingStatus);
  if (params.carrier) qs.set("carrier", params.carrier);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.printed) qs.set("printed", params.printed);
  if (params.orderType) qs.set("orderType", params.orderType);
  if (params.preOrder) qs.set("preOrder", params.preOrder);
  if (params.returnStatus) qs.set("returnStatus", params.returnStatus);
  return apiFetch<OrderListResponse>(`/api/orders?${qs.toString()}`);
}

/** Một dòng thống kê bốc hàng. `sku` null: dòng đơn không có SKU, hoặc sản phẩm có nhiều SKU. */
export interface PickSummaryRow {
  name: string;
  sku: string | null;
  qty: number;
  /** Phần số lượng thuộc đơn hỏa tốc — kho nhặt trước. */
  expressQty: number;
  imageUrl: string | null;
  /** Chỉ dòng theo sản phẩm: số SKU khác nhau. */
  skuCount?: number;
  /** Chữ hiển thị (19/11/2026) — `sku` vẫn là khóa gom, in ra thì dùng `sellerSku` (lib/order-lines.ts). */
  baseName?: string;
  variantName?: string | null;
  sellerSku?: string | null;
}

/** Một phân loại trong thẻ sản phẩm của dạng lưới. */
export interface PickVariantLine {
  variantName: string | null;
  sellerSku: string | null;
  qty: number;
  expressQty: number;
  imageUrl: string | null;
}

/** Một thẻ của dạng lưới (16/12/2026): sản phẩm + mọi phân loại cần lấy. */
export interface PickProductGroup {
  key: string;
  baseName: string;
  qty: number;
  expressQty: number;
  imageUrl: string | null;
  variants: PickVariantLine[];
}

export interface PickSummary {
  totals: { orders: number; qty: number; expressQty: number; skuCount: number; productCount: number };
  bySku: PickSummaryRow[];
  /** Vẫn tách từng phân loại, app mobile dùng; web dùng `productGroups`. */
  byProduct: PickSummaryRow[];
  productGroups: PickProductGroup[];
}

/** Thống kê bốc hàng theo đúng bộ lọc đang xem của bảng đơn. */
export function fetchOrderPickSummary(params: {
  shippingStatus?: string;
  channel?: ChannelFilterQuery;
  carrier?: string;
  search?: string;
  printed?: "yes" | "no" | "packed";
  orderType?: "single" | "multi";
  preOrder?: "yes" | "no";
  cancelRequested?: boolean;
}) {
  const qs = new URLSearchParams(channelFilterToQuery(params.channel));
  if (params.shippingStatus) qs.set("shippingStatus", params.shippingStatus);
  if (params.carrier) qs.set("carrier", params.carrier);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.printed) qs.set("printed", params.printed);
  if (params.orderType) qs.set("orderType", params.orderType);
  if (params.preOrder) qs.set("preOrder", params.preOrder);
  if (params.cancelRequested) qs.set("cancelRequested", "1");
  return apiFetch<PickSummary>(`/api/orders/pick-summary?${qs.toString()}`);
}

// ===== XỬ LÝ ĐƠN TẬP TRUNG (04/09): chuẩn bị hàng THẬT qua API sàn + in vận đơn =====

export type FulfillMethod = "PICKUP" | "DROPOFF";

/** Lựa chọn sắp xếp vận chuyển của seller cho MỘT gian trong hộp thoại Chuẩn bị hàng. */
export interface FulfillChoice {
  method: FulfillMethod;
  addressId?: string;
  pickupTimeId?: string;
  branchId?: string;
}

export interface ShippingOptionSlot {
  id: string;
  label: string;
}

export interface ShippingOptionAddress {
  id: string;
  label: string;
  isDefault: boolean;
  timeSlots: ShippingOptionSlot[];
}

export interface ShippingOptionGroup {
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  orderCount: number;
  /** PLATFORM: gọi sàn thật · INTERNAL: kênh offline · UNSUPPORTED: sàn giữ chỗ · ERROR: không hỏi được sàn */
  mode: "PLATFORM" | "INTERNAL" | "UNSUPPORTED" | "ERROR";
  methods: FulfillMethod[];
  pickupAddresses: ShippingOptionAddress[];
  dropoffBranches: ShippingOptionSlot[];
  note?: string;
  defaults: { method: FulfillMethod; addressId?: string; branchId?: string } | null;
}

export interface ExcludedOrder {
  orderCode: string;
  reason: string;
  channelId: string;
  channelName: ChannelName;
  shopName: string;
}

export interface ShippingOptionsResult {
  groups: ShippingOptionGroup[];
  /** Số đơn Chờ xử lý còn trong DB (đã trừ đơn khách chưa thanh toán). */
  pendingCount: number;
  /** Đơn bị loại trước khi hỏi sàn — hiện tại chỉ có lý do khách chưa thanh toán. */
  excluded: ExcludedOrder[];
  /** Số đơn khách chưa thanh toán trong lựa chọn (09/09) — hộp thoại báo thẳng. */
  unpaidCount: number;
}

/** Hỏi sàn phương án vận chuyển cho các gian có đơn đang chọn (chỉ đơn Chờ xử lý). */
export function fetchShippingOptions(orderIds: string[]) {
  return apiFetch<ShippingOptionsResult>(
    "/api/orders/bulk/shipping-options",
    { method: "POST", body: JSON.stringify({ orderIds }) }
  );
}

export interface BulkConfirmResult {
  confirmed: number;
  confirmedIds: string[];
  skipped: { orderCode: string; reason: string }[];
  /** Sàn từ chối — đơn ở nguyên Chờ xử lý kèm lý do. */
  failed: { orderCode: string; reason: string }[];
  notes?: { orderCode: string; note: string }[];
}

/** Lượt Chuẩn bị hàng chạy nền (14/10): request trả batchId ngay, hỏi tiến độ sau. */
export interface BulkConfirmStarted {
  batchId: string;
  total: number;
  skipped: { orderCode: string; reason: string }[];
  /**
   * 15/10: mọi đơn chọn đều đang ở đúng MỘT lượt trước còn chạy → máy chủ không
   * tạo lượt mới, trả batchId lượt cũ để theo dõi tiếp (bấm lại sau 6 giây
   * từng làm 20 đơn Shopee bị gọi sàn lần hai).
   */
  reattached?: boolean;
}

export interface BulkConfirmProgress extends BulkConfirmResult {
  batchId: string;
  status: "RUNNING" | "DONE" | "FAILED";
  total: number;
  /** Số đơn đã có kết quả (sàn nhận hoặc từ chối). */
  done: number;
  error: string | null;
}

/** Bắt đầu Chuẩn bị hàng THẬT (mass_ship_order / Batch Ship / pack+rts) — trả batchId ngay. */
export function startBulkConfirm(orderIds: string[], choices?: Record<string, FulfillChoice>) {
  return apiFetch<BulkConfirmStarted>("/api/orders/bulk/confirm", {
    method: "POST",
    body: JSON.stringify({ orderIds, choices }),
  });
}

/** Tiến độ + kết quả một lượt Chuẩn bị hàng. */
export function fetchBulkConfirmProgress(batchId: string) {
  return apiFetch<BulkConfirmProgress>(`/api/orders/bulk/confirm/${encodeURIComponent(batchId)}`);
}

const CONFIRM_POLL_MS = 1500;
/** Trần đợi một lượt chạy nền — Lazada vẫn gọi từng đơn (ước 1,5–3 giây / đơn, số 09/09) nên
 *  mẻ 300 đơn Lazada có thể tới ~15 phút; 27/11/2026 nới 15 → 25 phút theo trần 300 đơn. */
const CONFIRM_MAX_MS = 25 * 60_000;

/**
 * Chuẩn bị hàng THẬT cho nhiều đơn: bắt đầu lượt chạy nền rồi hỏi tiến độ tới
 * khi xong. `onProgress(done, total)` để hộp thoại hiện "đã sắp xếp x/y";
 * `onReattached()` khi máy chủ bảo theo dõi tiếp lượt trước thay vì tạo mới.
 * Trả cùng hình dạng BulkConfirmResult như trước để phần in không đổi.
 */
export async function bulkConfirmOrders(
  orderIds: string[],
  choices?: Record<string, FulfillChoice>,
  onProgress?: (done: number, total: number) => void,
  onReattached?: () => void
): Promise<BulkConfirmResult> {
  const started = await startBulkConfirm(orderIds, choices);
  if (started.reattached) onReattached?.();
  onProgress?.(0, started.total);
  const t0 = Date.now();
  for (;;) {
    await new Promise<void>((r) => setTimeout(r, CONFIRM_POLL_MS));
    let p: BulkConfirmProgress;
    try {
      p = await fetchBulkConfirmProgress(started.batchId);
    } catch (err) {
      // Mất mạng một nhịp không làm hỏng lượt đang chạy trên máy chủ — hỏi lại.
      if (err instanceof ApiError && err.status === 404) throw err;
      if (Date.now() - t0 > CONFIRM_MAX_MS) throw err;
      continue;
    }
    onProgress?.(p.done, p.total);
    if (p.status === "DONE") return p;
    if (p.status === "FAILED") throw new ApiError(500, p.error ?? "Lượt chuẩn bị hàng bị gián đoạn");
    if (Date.now() - t0 > CONFIRM_MAX_MS) {
      throw new ApiError(504, "Lượt chuẩn bị hàng chạy quá lâu — tải lại danh sách để xem đơn nào sàn đã nhận");
    }
  }
}

export interface LabelReadinessResult {
  /** id đơn đã sẵn vận đơn (hoặc không cần đợi: offline, chưa chuẩn bị…). */
  ready: string[];
  /** Sàn chưa cấp mã — hỏi lại sau vài giây. */
  waiting: { id: string; orderCode: string; reason?: string }[];
  /** Không hỏi được sàn cho gian này — vẫn in, /bulk/labels sẽ báo rõ. */
  failed: { orderCode: string; reason: string }[];
}

/**
 * Sàn đã cấp vận đơn cho đơn nào? Gọi lặp sau "Chuẩn bị hàng" tới khi waiting
 * rỗng rồi mới xin PDF — Shopee cấp mã vận đơn trễ vài giây sau ship_order.
 */
export function fetchLabelReadiness(orderIds: string[]) {
  return apiFetch<LabelReadinessResult>("/api/orders/bulk/label-readiness", {
    method: "POST",
    body: JSON.stringify({ orderIds }),
  });
}

export interface LabelSummary {
  orders: number;
  labels: number;
  pages: number;
  broken: number;
  failed: { orderCode: string; reason: string }[];
  /** id các đơn không có vận đơn sàn trong file — không đánh dấu đã in. */
  failedIds: string[];
  /** Vận đơn đã in chú thích / bật mẫu mà không in được (in nguyên phiếu sàn). Máy chủ cũ không gửi. */
  overlay?: { applied: number; missed: number };
  /** Riêng bộ khối mới (09/12/2026): thêm số tờ kèm cho đơn dài. */
  annotate?: { applied: number; missed: number; extraSheets: number; truncatedNotes: number; notReady: number };
}

/**
 * /bulk/labels trả 409 "Không có phiếu nào để in": KHÔNG đơn nào trong request có phiếu, kèm lý
 * do từng đơn. Tách lớp riêng để đường in mẻ lớn (lib/print-labels-chunked) bỏ qua riêng phần
 * đó mà vẫn in các phần còn lại.
 */
export class LabelsEmptyError extends ApiError {
  failed: LabelSummary["failed"];
  constructor(message: string, failed: LabelSummary["failed"]) {
    super(409, message);
    this.failed = failed;
  }
}

/**
 * Tải MỘT file PDF gồm vận đơn chính chủ của sàn + phiếu nhặt hàng Hubsell (A6).
 * Tóm tắt (đơn nào thiếu vận đơn) nằm ở header X-Hubsell-Labels (base64 JSON).
 * Máy chủ nhận tối đa 200 đơn / request; web in mẻ lớn qua fetchOrderLabelsPdfChunked
 * (lib/print-labels-chunked) — cắt 100 đơn / request rồi ghép trên trình duyệt.
 */
export async function fetchOrderLabelsPdf(
  orderIds: string[],
  opts: { labels: boolean; pickList: boolean }
): Promise<{ blob: Blob; summary: LabelSummary | null }> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/orders/bulk/labels`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ orderIds, labels: opts.labels, pickList: opts.pickList }),
    });
  } catch (err) {
    // 15/10: trước đây lỗi mạng ở đây là TypeError thô → hộp thoại Chuẩn bị hàng
    // dịch thành "Không kết nối được máy chủ" dù sàn ĐÃ nhận đơn. Đưa về cùng
    // ApiError(0) như apiFetch để câu báo nói đúng (mạng / chặn quảng cáo).
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, networkErrorMessage(), NETWORK_BLOCKED_CODE);
  }
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    let failed: LabelSummary["failed"] | null = null;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
      if (Array.isArray(body?.failed)) failed = body.failed;
    } catch {
      // giữ thông báo mặc định
    }
    if (res.status === 409 && failed) throw new LabelsEmptyError(message, failed);
    throw new ApiError(res.status, message);
  }
  let summary: LabelSummary | null = null;
  const raw = res.headers.get("X-Hubsell-Labels");
  if (raw) {
    try {
      const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
      summary = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      summary = null;
    }
  }
  return { blob: await res.blob(), summary };
}

/**
 * Tra một đơn theo mã quét được từ máy quét barcode/QR hoặc camera.
 * Trả 409 kèm danh sách gợi ý nếu mã khớp nhiều đơn.
 *
 * Không ra đơn mà máy chủ đã nhờ hỏi lại sàn ở nền (29/12/2026): 404 kèm thân `{ pending: true, retryAfterMs }` —
 * nơi gọi chờ rồi gọi lại với `recheck: true` (luật ở lib/scan-rescue.ts). Lượt `recheck` không xin hỏi sàn thêm.
 */
export function lookupOrderByCode(code: string, opts: { recheck?: boolean } = {}) {
  return apiFetch<{ order: Order }>(
    `/api/orders/lookup?code=${encodeURIComponent(code)}${opts.recheck ? "&recheck=1" : ""}`
  );
}

export type ReturnAging = "unknown" | "ok" | "warning" | "overdue";

/** Trạng thái vận chuyển chiều hoàn — backend tính ở lib/return-shipping.ts (13/11/2026). */
export type ReturnShippingState = "RETURNED" | "RETURNING" | "WAITING_BUYER" | "NO_SIGNAL";

export interface ReturnShipping {
  state: ReturnShippingState;
  /** Mốc kiện về tới shop — null khi chưa về hoặc nguồn không ghi giờ */
  at: string | null;
  /** Ai nói kiện đã về: sàn (API hoàn), hãng vận chuyển (mốc hành trình backend đã lưu) hay kho quét nhận */
  source: "platform" | "carrier" | "warehouse" | null;
  /** Kiện giao thất bại quay đầu (không phải khách trả hàng) */
  failedDelivery: boolean;
}

/**
 * Nhóm lọc theo Trạng thái vận chuyển (hàng chip của Đối soát đơn hoàn) — khớp
 * ReturnShippingFilter ở backend. FAILED_DELIVERY = kiện giao thất bại quay đầu, kho chưa
 * nhận, chưa có mốc hãng trả kiện. Hãng báo đã trả (backend lưu mốc lúc dòng được hỏi hãng,
 * 26/11/2026) thì đơn sang RETURNED.
 */
export type ReturnShippingFilter =
  | "RETURNED"
  | "RETURNING"
  | "WAITING_BUYER"
  | "FAILED_DELIVERY"
  | "NO_SIGNAL";

/**
 * Hạn khiếu nại của một đơn hoàn — docs/HAN-KHIEU-NAI-DON-HOAN.md. Dùng chung: cột Thời hạn của Đối soát đơn
 * hoàn + tab Đơn hoàn của Video đóng hàng.
 */
export type ReturnComplaintDue =
  | { state: "NOT_NEEDED"; failedDelivery: boolean }
  | { state: "NOT_STARTED"; failedDelivery: boolean }
  | { state: "UNKNOWN"; failedDelivery: boolean }
  | {
      state: "DUE";
      dueAt: string;
      /** platform = sàn trả (chốt) · platform_provisional = sàn trả tạm · rule = luật + mốc sàn · estimate = luật + giờ kho quét */
      source: "platform" | "platform_provisional" | "rule" | "estimate";
      failedDelivery: boolean;
      windowHours: number | null;
    };

export interface ReturnRow extends Order {
  /** Số ngày kể từ lúc sàn báo hoàn — null khi chưa rõ mốc bắt đầu */
  daysWaiting: number | null;
  agingLevel: ReturnAging;
  returnShipping: ReturnShipping;
  /**
   * Hãng đang chở kiện hoàn (24/12/2026) — thường khác hãng chiều giao. null = chưa rõ (khách chưa gửi kiện);
   * máy chủ cũ chưa trả trường này.
   */
  returnLegCarrier?: Carrier | null;
  /** Hạn khiếu nại — cột "Thời hạn" hiện đếm ngược khi state = DUE (docs/HAN-KHIEU-NAI-DON-HOAN.md). */
  complaintDue: ReturnComplaintDue;
}

export interface WarehouseReturnsResponse {
  items: ReturnRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  summary: Record<string, number>;
  /** Số đơn theo từng nhóm Trạng thái vận chuyển, đếm trong tình trạng kho đang lọc. */
  shippingCounts: Record<ReturnShippingFilter, number>;
  /**
   * Số đơn theo từng hãng vận chuyển (ALL + NONE = chưa rõ hãng + mọi mã Carrier): bấm hãng nào bảng ra đúng
   * số đó — đếm trong thẻ + chip + ô tìm đang bật, bỏ chính lọc hãng. Máy chủ cũ chưa trả trường này.
   */
  carrierCounts?: Record<string, number>;
  /** Cùng luật cho ô lọc hãng CHIỀU HOÀN (24/12/2026); NONE = chưa rõ hãng chiều hoàn. */
  returnCarrierCounts?: Record<string, number>;
  /** Tổng tiền đã đòi được — dành cho module Tài chính hạch toán sau */
  totalCompensated: number;
  thresholds: { warningDays: number; overdueDays: number };
  /** Hạn gần nhất trong các đơn sắp hết hạn khiếu nại (`summary.dueSoon` đơn, còn ≤ 24 giờ); null = không có. */
  dueSoonNearestAt: string | null;
}

/** Danh sách đối soát đơn hoàn của kho, kèm số ngày chờ và mức cảnh báo. */
export function fetchWarehouseReturns(params: {
  /** Tình trạng kho (thẻ to): một ReturnStatus, ISSUES, OVERDUE = chờ về đã quá hạn, DUE_SOON = sắp hết hạn khiếu nại. */
  status?: string;
  /** Trạng thái vận chuyển (hàng chip). */
  ship?: ReturnShippingFilter;
  /** Đơn vị vận chuyển: một mã Carrier, hoặc "NONE" = đơn chưa rõ hãng. Thu hẹp cả thẻ, chip lẫn danh sách. */
  carrier?: string;
  /** Hãng CHIỀU HOÀN (hãng đang chở kiện về): cùng bộ giá trị với `carrier`. */
  returnCarrier?: string;
  search?: string;
  channel?: ChannelFilterQuery;
  /** Lọc theo ngày sàn báo hoàn; null / bỏ trống = toàn bộ thời gian. */
  range?: DateRange | null;
  /** true = sàn báo hoàn mới nhất trước; mặc định đơn chờ lâu nhất trước. */
  newestFirst?: boolean;
  page?: number;
  pageSize?: number;
}) {
  const qs = new URLSearchParams({
    ...channelFilterToQuery(params.channel),
    ...rangeToQuery(params.range ?? undefined),
  });
  if (params.newestFirst) qs.set("sort", "newest");
  if (params.status) qs.set("status", params.status);
  if (params.ship) qs.set("ship", params.ship);
  if (params.carrier) qs.set("carrier", params.carrier);
  if (params.returnCarrier) qs.set("returnCarrier", params.returnCarrier);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  return apiFetch<WarehouseReturnsResponse>(
    `/api/warehouse/returns?${qs.toString()}`
  );
}

/** Kéo về các đơn sàn báo đang hoàn (bản giả lập — chưa có API sàn thật). */
export function syncWarehouseReturns() {
  return apiFetch<{ synced: number; orderCodes: string[] }>(
    "/api/warehouse/returns/sync",
    { method: "POST" }
  );
}

/**
 * Chốt kết quả khiếu nại cho đơn hư hỏng/mất.
 * CẢ HAI kết quả đều KHÔNG cộng lại tồn kho — hàng được đền bằng tiền.
 */
export function updateReturnClaim(
  orderId: string,
  outcome: "COMPENSATED" | "REJECTED",
  /** Bắt buộc > 0 khi được đền bù; bỏ qua khi không được đền */
  amount?: number,
  note?: string
) {
  return apiFetch<{ order: Order }>(
    `/api/warehouse/returns/${orderId}/claim`,
    { method: "POST", body: JSON.stringify({ outcome, amount, note }) }
  );
}

/**
 * CÔNG ĐOẠN 1 — quét nhận: ghi nhận kiện hàng hoàn ĐÃ VỀ TAY kho.
 * KHÔNG cộng tồn kho; việc nhập kho là bước riêng (processOrderReturn hoặc
 * bulkInboundReturns). `unannounced` = true khi sàn chưa kịp báo hoàn đơn này.
 */
/** Chặng hoàn của một kiện giao thất bại, đọc từ hành trình hãng vận chuyển (13/11/2026). */
export type ReturnCarrierStatus =
  | {
      status: "ok";
      /** RETURNED = hãng báo đã trả kiện về shop; NO_SIGNAL = hành trình chưa có mốc hoàn */
      state: "RETURNED" | "RETURNING" | "NO_SIGNAL";
      /** Mốc hãng trả kiện (chỉ khi RETURNED) */
      at: string | null;
      /** Mốc mới nhất của hành trình, nguyên văn hãng */
      latest: { at: string | null; description: string } | null;
      fetchedAt: string | null;
    }
  | { status: "unsupported" }
  | { status: "error" };

/** Số đơn tối đa mỗi lần hỏi hãng — khớp RETURN_LEG_BATCH_MAX ở backend. */
export const RETURN_CARRIER_BATCH = 10;

/**
 * Hỏi hãng đã trả kiện chưa cho các đơn giao thất bại quay đầu đang chờ về (tối đa
 * RETURN_CARRIER_BATCH đơn / lần, mỗi đơn 1 call sàn, backend đệm 10 phút).
 */
export function fetchReturnCarrierStatus(ids: string[]) {
  return apiFetch<{ items: Record<string, ReturnCarrierStatus> }>(
    "/api/warehouse/returns/carrier-status",
    { method: "POST", body: JSON.stringify({ ids }) }
  );
}

export function receiveWarehouseReturn(orderId: string) {
  return apiFetch<{ order: Order; unannounced: boolean }>(
    `/api/warehouse/returns/${orderId}/receive`,
    { method: "POST" }
  );
}

/**
 * CÔNG ĐOẠN 2 — NHẬP KHO CÁC ĐƠN ĐANG TÍCH trên một trang (tối đa 100): cộng
 * ngược tồn kho cho đơn Đã nhận / Chờ hàng về trong danh sách id.
 */
export function bulkInboundReturns(ids: string[]) {
  return apiFetch<{
    processed: number;
    restockedUnits: number;
    orders: {
      orderCode: string;
      restored: {
        productName: string;
        restoredQuantity: number;
        newQuantity: number;
      }[];
    }[];
    failed: { orderCode: string; error: string }[];
    /** Đơn được tích nhưng không còn ở trạng thái nhập kho được. */
    skipped: number;
  }>("/api/orders/returns/bulk-inbound", {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
}

/** NHẬN HÀNG các đơn đang tích (Chờ hàng về → Đã nhận · chờ nhập kho). Tối đa 100 đơn. */
export function bulkReceiveReturns(ids: string[]) {
  return apiFetch<{ processed: number; skipped: number }>(
    "/api/warehouse/returns/bulk-receive",
    { method: "POST", body: JSON.stringify({ ids }) }
  );
}

/** BÁO HỎNG / MẤT các đơn đang tích — không cộng tồn, giá vốn thành Thất thu hàng mất/hỏng. */
export function bulkDamagedReturns(ids: string[], reason?: string, note?: string) {
  return apiFetch<{ processed: number; skipped: number }>(
    "/api/orders/returns/bulk-damaged",
    { method: "POST", body: JSON.stringify({ ids, reason, note }) }
  );
}

/**
 * CÔNG ĐOẠN 2 — xử lý lẻ kiện hàng đã nhận: INTACT thì nhập kho (cộng ngược
 * tồn kho), DAMAGED thì gắn cờ chờ khiếu nại.
 */
export function processOrderReturn(
  orderId: string,
  condition: "INTACT" | "DAMAGED",
  note?: string
) {
  return apiFetch<{
    order: Order;
    restored: {
      productName: string;
      restoredQuantity: number;
      newQuantity: number;
    }[];
    stockSkippedReason: string | null;
  }>(`/api/orders/${orderId}/return`, {
    method: "POST",
    body: JSON.stringify({ condition, note }),
  });
}

/**
 * Đánh dấu đã in phiếu. Gọi SAU khi cửa sổ in mở thành công — nếu đánh dấu
 * ngay lúc lấy dữ liệu, trình duyệt chặn pop-up là đơn bị ghi "đã in" trong
 * khi chưa có tờ phiếu nào ra giấy.
 */
export function markOrdersPrinted(orderIds: string[]) {
  return apiFetch<{ markedPrinted: number }>("/api/orders/bulk/mark-printed", {
    method: "POST",
    body: JSON.stringify({ orderIds }),
  });
}

// ===== ĐÓNG GÓI & BÀN GIAO (01/11/2026) — bước nội bộ sau in phiếu, không gọi sàn =====

export type PackingScanResult = "PACKED" | "ALREADY_PACKED" | "REJECTED";
export type PackingRejectReason = "CANCELLED" | "NOT_CONFIRMED" | "DELIVERED" | "ON_HANDOVER_SHEET";
export type PackingWarning = "CANCEL_REQUESTED" | "NOT_PRINTED" | "ALREADY_SHIPPING";

/** Đơn rút gọn trả về từ màn quét / danh sách chờ bàn giao (không kèm dòng hàng). */
export interface PackingOrder {
  id: string;
  orderCode: string;
  customerName: string;
  customerPhone: string | null;
  totalAmount: string | number;
  paymentStatus: string;
  shippingStatus: ShippingStatus;
  carrier: Carrier | null;
  shippingCarrierName: string | null;
  /** Nhãn hãng để hiện/gom: tên nguyên văn sàn → nhãn enum → "Chưa rõ hãng" */
  carrierLabel: string;
  trackingCode: string | null;
  labelPrintedAt: string | null;
  packingDoneAt: string | null;
  handoverSheetId: string | null;
  cancelRequestedAt: string | null;
  cancelRequestReason: string | null;
  itemCount: number;
  createdAt: string;
  channel: { channelName: ChannelName; shopName: string };
}

export interface PackingScanResponse {
  result: PackingScanResult;
  reason: PackingRejectReason | null;
  /** Câu báo in to khi bị chặn (máy chủ soạn sẵn để web/mobile cùng chữ) */
  reasonText: string | null;
  warnings: PackingWarning[];
  warningTexts: string[];
  order: PackingOrder;
}

/** Quét một kiện ở bước Đã đóng gói. 404 không thấy, 409 khớp nhiều đơn (ApiError). */
export function scanPacking(code: string) {
  return apiFetch<PackingScanResponse>("/api/orders/packing/scan", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

/** Bỏ dấu đã đóng gói (quét nhầm / đơn hủy sau khi gói đã lấy kiện ra). */
export function unmarkPacking(orderId: string) {
  return apiFetch<{ ok: true }>("/api/orders/packing/unmark", {
    method: "POST",
    body: JSON.stringify({ orderId }),
  });
}

export interface HandoverSheetSummary {
  id: string;
  code: string;
  carrier: Carrier | null;
  carrierLabel: string;
  orderCount: number;
  createdAt: string;
  createdByName: string | null;
}

/** Lập biên bản bàn giao từ đơn chờ (mặc định tất cả) — mỗi hãng một biên bản. */
export function createHandoverSheets(orderIds?: string[]) {
  return apiFetch<{ sheets: Array<Pick<HandoverSheetSummary, "id" | "code" | "carrierLabel" | "orderCount">> }>(
    "/api/orders/packing/handover-sheets",
    { method: "POST", body: JSON.stringify(orderIds ? { orderIds } : {}) }
  );
}

/** Tải PDF một hoặc nhiều biên bản (mỗi tờ một trang mới). */
export async function fetchHandoverSheetsPdf(ids: string[]): Promise<Blob> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/orders/packing/handover-sheets/pdf?ids=${encodeURIComponent(ids.join(","))}`, {
      cache: "no-store",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, networkErrorMessage(), NETWORK_BLOCKED_CODE);
  }
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.blob();
}

export function updateOrderStatus(id: string, shippingStatus: string) {
  return apiFetch<{
    order: Order;
    restored: { productName: string; restoredQuantity: number; newQuantity: number }[];
    /** Hủy đơn đã giao cho vận chuyển ở shop "cộng tồn khi kho nhận kiện": chưa cộng, đơn chờ hàng về. */
    awaitingReturn?: boolean;
  }>(`/api/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ shippingStatus }),
  });
}

/** Shop chấp nhận (accept=true) / từ chối yêu cầu hủy của khách trên sàn (23/10/2026). */
export function decideCancelRequest(id: string, accept: boolean) {
  return apiFetch<{
    orderCode: string;
    accepted: boolean;
    shippingStatus: ShippingStatus;
    cancelRequestedAt: string | null;
  }>(`/api/orders/${id}/cancel-request/decide`, {
    method: "POST",
    body: JSON.stringify({ accept }),
  });
}

// ----- Báo cáo tài chính (chỉ Admin) -----

export function fetchAnalytics(range?: DateRange, channel?: ChannelFilterQuery) {
  return apiFetch<AnalyticsResponse>(
    withRange("/api/analytics", range, channel)
  );
}

// ----- Chi phí hoạt động (chỉ Admin) -----

export function fetchExpenses(range?: DateRange) {
  return apiFetch<OperatingExpense[]>(withRange("/api/expenses", range));
}

export function createOperatingTxn(data: {
  direction?: TransactionDirection; // mặc định EXPENSE
  name: string;
  amount: number;
  fundChannelId?: string; // module bắt buộc; quick-add dashboard có thể bỏ
  fundPlatform?: ChannelName; // khoản chung CẤP SÀN: bỏ fundChannelId, gửi sàn ở đây
  fundSource?: FundSourceType;
  category?: ExpenseCategory; // chỉ với CHI
  type?: ExpenseType; // chỉ với CHI
  appliedSku?: string; // chỉ với CHI biến đổi
  note?: string;
  expenseDate?: string;
}) {
  return apiFetch<{ id: string }>("/api/expenses", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function deleteExpense(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/expenses/${id}`, { method: "DELETE" });
}

// ----- Chi phí định kỳ của SHOP (luật tự ghi khoản chi theo lịch) -----
// (Khác bộ "Chi phí cố định hàng tháng" của Sổ quỹ HQ ở cuối tệp: HqRecurringExpense.)

export function fetchShopRecurringExpenses() {
  return apiFetch<ShopRecurringExpense[]>("/api/expenses/recurring");
}

export function createShopRecurringExpense(data: {
  name: string;
  amount: number;
  cadence: RecurringCadence;
  startDay: string;
  /** Bắt buộc với hằng ngày; tháng / năm bỏ trống = tới khi bấm Dừng. */
  endDay?: string;
  category: ExpenseCategory;
  type: ExpenseType;
  appliedSku?: string;
  fundChannelId?: string;
  fundPlatform?: ChannelName;
  note?: string;
}) {
  // created = số khoản đã ghi bù ngay (ngày bắt đầu ≤ hôm nay).
  return apiFetch<{ id: string; created: number }>("/api/expenses/recurring", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** Dừng: thôi ghi từ ngày mai, các khoản đã ghi giữ nguyên. */
export function stopShopRecurringExpense(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/expenses/recurring/${id}/stop`, { method: "POST" });
}

/** Xóa luật + MỌI khoản luật đã ghi. */
export function deleteShopRecurringExpense(id: string) {
  return apiFetch<{ ok: boolean; deletedEntries: number }>(`/api/expenses/recurring/${id}`, {
    method: "DELETE",
  });
}

// ----- Module Tài chính chuyên sâu /api/finance (chỉ Admin) -----

export interface LossOrder {
  id: string;
  orderCode: string;
  customerName: string;
  channelName: ChannelName | string;
  shopName: string;
  createdAt: string;
  revenue: number;
  platformFee: number;
  isSettled: boolean; // phí đã quyết toán hay còn tạm tính
  cost: number;
  profit: number; // ≤ 0 = lỗ
  isLoss: boolean;
  lossReason: "COST" | "FEE" | null; // COST = lỗ do giá vốn, FEE = lỗ do chi phí sàn
  warning?: string; // "Chưa nhập giá vốn"
}

// Một dòng chi tiết trong thẻ bóc tách dòng tiền
export interface BreakdownItem {
  key: string;
  label: string;
  hint: string; // nội dung tooltip giải thích công thức
  amount: number;
  percent: number;
  count?: number; // số đơn (nếu có)
}

export interface FinanceBreakdown {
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
    /** Đơn chưa có giá vốn — đang tính với giá vốn 0 đ; số đơn để nhắc nhập. */
    missingCost?: MissingCostSummary;
  };
}

/**
 * Đơn chưa có giá vốn của kỳ: số đơn để nhắc nhập giá vốn. Từ 04/11/2026 (anh
 * Trung chốt 02/11) lợi nhuận tính như giá vốn 0 đ nên đẳng thức mọi trang là
 * Doanh thu − Chi phí = Lợi nhuận; `excludedProfit` giữ tên cho tương thích
 * nhưng backend LUÔN trả 0 (30/09 → 04/11 là phần lợi nhuận bị loại).
 */
export interface MissingCostSummary {
  orderCount: number;
  excludedProfit: number;
}

export interface FinanceAnalytics {
  /** Kỳ vượt 20.000 đơn — backend dừng đọc, số là cận dưới. */
  truncated?: boolean;
  /** Nguồn số: "ledger" = sổ cái đơn (mặc định từ 30/09/2026), "orders" = kéo đơn (đường cũ). */
  /** Số đơn trong kỳ đang chờ sổ cái tính lại — số trên trang có thể lệch nhỏ vài phút. */
  ledgerPending?: number;
  deliveredOrderCount: number;
  totalRevenue: number;
  totalCost: number;
  totalPlatformFee: number;
  pendingPayout: number; // tiền chờ về (dự kiến)
  settledPayout: number; // tiền thực tế đã quyết toán
  pendingOrderCount: number;
  settledOrderCount: number;
  /**
   * Bán tại quầy (03/12/2026): tiền THỰC vào quầy trong kỳ theo ngày nhận (`collected` = phần thu nợ nằm trong
   * cash + transfer) + khách đang nợ lúc này. null / thiếu = shop chưa bán tại quầy hoặc bộ lọc không gồm gian quầy.
   */
  counter?: { cash: number; transfer: number; collected: number; receivableNow: number; owingCount: number } | null;
  breakdown: FinanceBreakdown;
  grossProfit: number;
  totalOperatingExpense: number;
  fixedExpense: number;
  variableExpense: number;
  netProfit: number;
  /** Khối THUẾ từ cấu hình trang "Thuế bổ sung" (module Hóa đơn & Thuế). */
  taxes: {
    calculationBase: TaxCalculationBase;
    platformTaxPercent: number;
    customTaxPercent: number;
    filterPeriod: TaxFilterPeriod;
    /** Sàn ĐÃ trích trên đơn quyết toán — chỉ đối soát, đã nằm trong tiền thực nhận. */
    platformTaxActual: number;
    /** Ước tính cho đơn chưa quyết toán — ĐÃ trừ vào netProfitAfterTax. */
    platformTaxEstimated: number;
    platformTaxTotal: number;
    additionalTax: number;
    netProfitAfterTax: number;
  };
  series: { date: string; label: string; revenue: number; cost: number }[];
  /** Luôn false từ 30/07 — thu/chi vận hành đã lọc theo sàn/gian (fundChannel). */
  operatingExpenseIsShopWide: boolean;
}

// ----- Đối soát & khiếu nại chênh lệch phí vận chuyển -----

export type ShippingDisputeStatus =
  | "CHO_KHIEU_NAI"
  | "DANG_KHIEU_NAI"
  | "DA_DOI_SOAT";

/** Dòng hàng gọn của một đơn ở các bảng Kiểm toán phí — để biết đơn đó là hàng gì. */
export interface OrderLineBrief {
  sku: string;
  name: string;
  /** Tên phân loại tra từ danh mục gian; "" = không biết. */
  variation: string;
  quantity: number;
}

export interface ShippingDiscrepancy {
  id: string;
  orderCode: string;
  channelName: ChannelName;
  shopName: string;
  settledAt: string | null;
  createdAt: string;
  shippingFeeQuoted: number; // Shopee: cước sàn báo lúc đặt; TikTok: khách trả
  shippingFeeActual: number; // cước thực tế sàn trừ
  /** Phần cước đã được phủ (khách trả + sàn trợ) = thực tế − shop chịu; nhất quán 3 sàn. */
  coveredFee: number;
  discrepancy: number; // ÂM = số tiền shop bị mất
  status: ShippingDisputeStatus;
  /** Mã vận đơn chiều đi (null = sàn chưa cấp / đơn offline). */
  trackingCode: string | null;
  /** Nguyên nhân lệch (31/10/2026) — nhãn ở lib/shipping-diff-reason.ts. */
  reason: ShippingDiffReason;
  /** true = ca khiếu nại đòi lại được; false = chi phí ship theo chính sách sàn. */
  claimable: boolean;
  /** Tiền lệch tách theo chiều đi / chiều về / phụ phí / sàn bồi; null = chưa tách được (Shopee, Lazada). Thiếu = backend cũ. */
  parts?: ShipDiffParts | null;
  /** Cước chiều đi bóc thành cước · khách trả · sàn trợ · voucher shop (đơn TikTok có bản kê). Thiếu = backend cũ. */
  outbound?: ShipOutboundDetail | null;
  /** Từng khoản phụ phí ĐÃ GỌI ĐƯỢC TÊN, khoản lớn trước; [] = không có / bản kê cũ chưa lưu tên. Thiếu = backend cũ. */
  surcharges?: ShipSurchargeItem[];
  /** Nhãn chip của đơn có phụ phí gọi được tên ("Phí dịch vụ kho vận", tiền = tổng các khoản). */
  surchargeChip?: { label: string; amount: number } | null;
  /** Đơn hủy / trả hàng đã trả phí Bảo đảm phí vận chuyển mà vẫn lệch. Thiếu = backend cũ. */
  guaranteeGap?: ShipGuaranteeGap | null;
  /** Thiếu = backend cũ. */
  items?: OrderLineBrief[];
}

export interface ShippingDiscrepancyResponse {
  summary: {
    totalOrders: number;
    totalDiscrepancy: number; // âm — chỉ ca khiếu nại được
    policyDiscrepancy: number; // âm — shop chịu theo chính sách sàn
    pendingCount: number;
    reasonCounts: Partial<Record<ShippingDiffReason, number>>;
    /** Mọi đơn lệch của gian + kỳ + trạng thái, KHÔNG theo bộ lọc nguyên nhân. Thiếu = backend cũ. */
    allOrders?: number;
    /** Đơn hủy / trả hàng có bảo đảm mà vẫn lệch (tiền dương), không theo bộ lọc nguyên nhân. Thiếu = backend cũ. */
    guaranteeGap?: { orders: number; amount: number; notReimbursed: number; partial: number };
  };
  page: number;
  pageSize: number;
  pageCount: number;
  items: ShippingDiscrepancy[];
}

export function fetchShippingDiscrepancies(params: {
  page?: number;
  pageSize?: number;
  channel?: ChannelFilterQuery;
  status?: string;
  reason?: ShippingDiffReasonFilter;
  /** true = chỉ đơn hủy / trả hàng đã trả phí Bảo đảm phí vận chuyển mà vẫn lệch. */
  guarantee?: boolean;
  range?: DateRange;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
  });
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params.status) qs.set("status", params.status);
  if (params.reason) qs.set("reason", params.reason);
  if (params.guarantee) qs.set("guarantee", "1");
  return apiFetch<ShippingDiscrepancyResponse>(
    `/api/finance/shipping-discrepancies?${qs.toString()}`
  );
}

export function updateShippingDisputeStatus(
  orderId: string,
  status: ShippingDisputeStatus
) {
  return apiFetch<{ id: string; orderCode: string; status: ShippingDisputeStatus }>(
    `/api/finance/shipping-discrepancies/${orderId}/status`,
    { method: "PATCH", body: JSON.stringify({ status }) }
  );
}

// Lệch ship THEO SẢN PHẨM (Kiểm toán phí › Truy thu phí ship › Theo sản phẩm, 10/11/2026).

export type ShipDiffProductSort = "amount" | "orders" | "avg";

export interface ShipDiffReasonTotal {
  reason: ShippingDiffReason;
  /** Số đơn lệch vì nguyên nhân này. */
  orders: number;
  /** Tiền ship shop chịu thêm (dương). */
  amount: number;
}

export interface ShipDiffProductRow {
  key: string;
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  /** Id sản phẩm trên sàn; null = đơn cũ chưa có id (gom theo mã SKU) hoặc dòng "chưa rõ sản phẩm". */
  itemId: string | null;
  sku: string | null;
  productName: string;
  imageUrl: string | null;
  /** true = các đơn không có dữ liệu dòng hàng. */
  unattributed: boolean;
  /** Tiền ship shop chịu thêm đã chia cho sản phẩm theo giá trị dòng (dương). */
  amount: number;
  orders: number;
  avgPerOrder: number;
  /** Tổng đơn của sản phẩm trong kỳ, không tính đơn hủy trước khi gửi; null = chưa đếm được. */
  totalOrders: number | null;
  /** % đơn của sản phẩm bị lệch; null = chưa đếm được. */
  rate: number | null;
  topReason: ShippingDiffReason;
  /** Tiền nhiều trước. */
  reasons: ShipDiffReasonTotal[];
}

export interface ShipDiffByProductResponse {
  summary: {
    /** Theo bộ lọc nguyên nhân; bằng tổng cột "Shop chịu" của mọi trang. */
    totalAmount: number;
    orders: number;
    productCount: number;
    /** Mọi đơn trong phạm vi + kỳ, KHÔNG theo bộ lọc nguyên nhân (chip lọc). */
    reasons: (ShipDiffReasonTotal & { claimable: boolean })[];
  };
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
  items: ShipDiffProductRow[];
}

export function fetchShipDiffByProduct(params: {
  page: number;
  pageSize: number;
  sort: ShipDiffProductSort;
  dir: "asc" | "desc";
  reason?: ShippingDiffReasonFilter;
  channel?: ChannelFilterQuery;
  range?: DateRange;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
    page: String(params.page),
    pageSize: String(params.pageSize),
    sort: params.sort,
    dir: params.dir,
  });
  if (params.reason) qs.set("reason", params.reason);
  return apiFetch<ShipDiffByProductResponse>(
    `/api/finance/shipping-discrepancies/by-product?${qs.toString()}`
  );
}

// ----- Kiểm toán phí sàn (trang /finance/fee-audit) -----
// Rổ #1 (truy thu ship) tái dùng fetchShippingDiscrepancies phía trên — một
// nguồn số với trang Đối soát phí ship của kho, chỉ khác góc nhìn.

export type FeeAuditStatus = "CHO_XU_LY" | "DANG_KHIEU_NAI" | "DA_XU_LY" | "BO_QUA";

export interface FeeAuditSummary {
  /** Rổ #1 — truy thu phí ship (shippingFeeDiff). Số tiền trả DƯƠNG. */
  ship: {
    orders: number;
    totalMissing: number;
    pendingCount: number;
    /** Đơn hủy / trả hàng đã trả phí Bảo đảm phí vận chuyển mà shop vẫn chịu thêm (nằm trong totalMissing). Thiếu = backend cũ. */
    guaranteeGap?: { orders: number; amount: number };
  };
  /** Rổ #2 — sàn trả thiếu so với số CHÍNH SÀN tự ước tính (chỉ Shopee). */
  payout: { orders: number; totalMissing: number; pendingCount: number };
  /** Rổ #3 — giao xong quá hạn sàn chưa giải ngân. */
  pending: { orders: number; totalWaiting: number };
}

/** Một dòng diff ước tính ↔ quyết toán của rổ "sàn trả thiếu". */
export interface PayoutShortfallDetailItem {
  key: string;
  label: string;
  expected: number;
  actual: number;
  /** Tiền shop nhận thiếu vì thành phần này so với ước tính (âm = nhận dư). */
  lost: number;
  /** true = tính vào số "trả thiếu"; false = khoản chính đáng, chỉ ghi nhận. */
  accused: boolean;
  note?: string;
}

export interface FeeAuditPayoutItem {
  id: string;
  orderCode: string;
  channelName: ChannelName;
  shopName: string;
  settledAt: string | null;
  expectedPayout: number; // số sàn tự ước tính trước giải ngân
  actualPayout: number; // số thật về ví
  shortfall: number; // DƯƠNG = sàn trả thiếu bấy nhiêu
  /** Diff từng thành phần — null với đơn tính theo chế độ tương thích cũ. */
  detail: PayoutShortfallDetailItem[] | null;
  status: FeeAuditStatus;
  items?: OrderLineBrief[];
}

export interface FeeAuditPendingItem {
  id: string;
  orderCode: string;
  channelName: ChannelName;
  shopName: string;
  createdAt: string;
  deliveredAt: string | null;
  amountWaiting: number; // ước tính của sàn nếu có, không thì giá trị đơn
  daysWaiting: number;
  /** false = đơn cũ chưa có mốc giao, số ngày tính từ ngày đặt (thận trọng hơn). */
  sinceDelivered: boolean;
  items?: OrderLineBrief[];
}

export type FeeAuditResponse = {
  summary: FeeAuditSummary;
  page: number;
  pageSize: number;
  pageCount: number;
} & (
  | { tab: "payout"; items: FeeAuditPayoutItem[] }
  | { tab: "pending"; items: FeeAuditPendingItem[] }
);

export function fetchFeeAudit(params: {
  tab: "payout" | "pending";
  page?: number;
  pageSize?: number;
  channel?: ChannelFilterQuery;
  status?: string;
  range?: DateRange;
}) {
  const qs = new URLSearchParams({
    tab: params.tab,
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
  });
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params.status) qs.set("status", params.status);
  return apiFetch<FeeAuditResponse>(`/api/finance/fee-audit?${qs.toString()}`);
}

export function updateFeeAuditStatus(orderId: string, status: FeeAuditStatus) {
  return apiFetch<{ id: string; orderCode: string; status: FeeAuditStatus }>(
    `/api/finance/fee-audit/${orderId}/status`,
    { method: "PATCH", body: JSON.stringify({ status }) }
  );
}

// ----- Cấu hình giá vốn theo SKU -----

export type SkuChannelFilter = "all" | "shopee" | "tiktok" | "lazada" | "offline";

export interface SkuProduct {
  skuId: string; // id dùng để cập nhật giá vốn
  productId: string; // "" nếu SKU sàn chưa liên kết kho gốc
  sku: string;
  /** Mã kho của sản phẩm đã nối; có thể khác mã SKU sàn. Thiếu = máy chủ bản cũ hoặc chưa nối. */
  stockSku?: string | null;
  productName: string;
  variantName: string | null; // phân loại (màu/size) theo tên trên sàn
  channelName: ChannelName;
  /** id gian — "" với hàng kho nội bộ (Offline). Bộ lọc "Gian hàng" dùng cột này. */
  channelId: string;
  /** Tên gian hàng cụ thể ("Kho nội bộ" với hàng offline) — cột Cửa hàng của bảng. */
  shopName: string;
  imageUrl: string | null;
  sellingPrice: string;
  /** Giá vốn HIỆU LỰC của SKU trên gian này. */
  costPrice: string;
  /**
   * Giá vốn theo gian (11/10/2026): "shop" = giá riêng của gian, "default" =
   * đang theo giá mặc định của sản phẩm kho đã nối, "none" = chưa có.
   */
  costSource: "shop" | "default" | "none";
  /** false = SKU sàn chưa nối kho gốc. */
  linked: boolean;
  /** ACTIVE = đang bán trên sàn; DELISTED = sàn đã gỡ/ẩn/xóa (giữ để đơn cũ tra giá vốn). */
  status: "ACTIVE" | "DELISTED";
  /** Mã SẢN PHẨM trên sàn (item_id / product_id) — null với hàng kho nội bộ. */
  itemId: string | null;
  /** Mã PHÂN LOẠI trên sàn (model_id / sku_id) — null nếu sàn không tách phân loại. */
  modelId: string | null;
  /** Danh tính dòng trên sàn nguyên văn ("item-model") — khớp dòng đơn thiếu giá vốn. Thiếu = backend cũ. */
  externalId?: string | null;
}

/**
 * Một SKU đã BÁN TRONG KỲ mà chưa có giá vốn (dòng "N đơn chưa có giá vốn" ở
 * Báo cáo dòng tiền / Tổng quan bấm vào). Danh tính theo sàn: gian + id lá + mã.
 */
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
  truncated: boolean;
  ledgerPending: number;
}

export function fetchMissingCostSkus(range?: DateRange, channel?: ChannelFilterQuery) {
  return apiFetch<MissingCostSkuList>(
    withRange("/api/finance/sku-products/missing-cost", range, channel)
  );
}

/** Gian đang kéo danh mục: vừa nối chưa kéo xong lần đầu, hoặc vừa bấm xin kéo (worker đang kéo nền). */
export interface CatalogPendingChannel {
  id: string;
  channelName: ChannelName;
  shopName: string;
}

/** Trạng thái kéo danh mục của một gian online (03/11/2026) — nút "Đồng bộ từ sàn" đọc để báo xong/lỗi. */
export interface CatalogSyncChannelState {
  id: string;
  channelName: ChannelName;
  shopName: string;
  lastProductSyncAt: string | null;
  productSyncError: string | null;
  pending: boolean;
}

/** Bộ lọc gửi máy chủ khi gian lớn được chia trang ở DB (lát 3.8, 03/11/2026). */
export interface SkuProductsPageQuery {
  q: string;
  shop: string;
  status: string;
  listing: string;
  page: number;
  pageSize: number;
}

export function fetchSkuProducts(
  channel: SkuChannelFilter = "all",
  q = "",
  /** Có = xin chia trang ở DB nếu gian vượt trần; gian nhỏ vẫn nhận đủ danh sách như cũ. */
  paged?: SkuProductsPageQuery
) {
  const qs = new URLSearchParams({ channel });
  if (paged) {
    qs.set("paged", "1");
    qs.set("q", paged.q);
    qs.set("shop", paged.shop);
    qs.set("status", paged.status);
    qs.set("listing", paged.listing);
    qs.set("page", String(paged.page));
    qs.set("pageSize", String(paged.pageSize));
  } else if (q) {
    qs.set("q", q);
  }
  return apiFetch<{
    channel: string;
    total: number;
    /** Gian lớn (03/11/2026): máy chủ chỉ trả `limit` dòng đầu (ưu tiên đang bán, chưa có giá riêng)
     *  trong `totalRows`; ô tìm phải gửi `q` để tìm trong toàn bộ danh mục. Thiếu = máy chủ bản cũ. */
    truncated?: boolean;
    totalRows?: number;
    limit?: number;
    /** Có = trang này do máy chủ chia, `items` chỉ gồm các dòng của trang. */
    serverPage?: {
      page: number;
      pageSize: number;
      filteredRows: number;
      totalGroups: number;
      delistedCount: number;
      shops: { key: string; name: string }[];
    } | null;
    missingCostCount: number;
    /** Thiếu = backend bản cũ chưa trả trường này. */
    catalogPending?: CatalogPendingChannel[];
    items: SkuProduct[];
  }>(`/api/finance/sku-products?${qs.toString()}`);
}

/** Bản nhẹ để hỏi theo nhịp trong lúc chờ danh mục về (gian mới / vừa xin kéo). */
export interface SkuSearchScope {
  q: string;
  channel: string;
  shop: string;
  listing: string;
  status: string;
}

export interface SkuSearchApplySummary {
  matched: number;
  missing: number;
  filled: number;
  everywhere: number;
}

export interface SkuSearchApplyPreview {
  rows: number;
  fill: number;
  overwrite: number;
  levels: { cost: number; rows: number }[];
  levelCount: number;
  samples: string[];
  middleRows: number;
  middleSamples: string[];
}

/** Số mã khớp từ khóa + bộ lọc, cho dải áp giá. */
export function fetchSkuSearchSummary(scope: SkuSearchScope) {
  const p = new URLSearchParams({ ...scope });
  return apiFetch<SkuSearchApplySummary>(`/api/finance/sku-products/search-summary?${p.toString()}`);
}

/** Xem trước đúng những gì sẽ ghi khi áp một giá cho các mã vừa tìm. */
export function previewCostForSearch(body: SkuSearchScope & { costPrice: number; overwrite: boolean }) {
  return apiFetch<SkuSearchApplyPreview>("/api/finance/cost-prices/apply-search/preview", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Áp một giá cho tất cả mã vừa tìm. expectedRows = số khách đã thấy; lệch thì máy chủ trả 409, không ghi gì. */
export function applyCostToSearch(
  body: SkuSearchScope & { costPrice: number; overwrite: boolean; expectedRows: number }
) {
  return apiFetch<{ updated: number; backfilledOrderLines: number }>("/api/finance/cost-prices/apply-search", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// ----- "Lấy giá vốn từ Tổng kho" (27/11/2026) — SKU sàn đã nối đang đặt giá vốn riêng chuyển sang theo giá kho -----

export interface CostFromWarehouseRow {
  id: string;
  shopName: string;
  channelName: ChannelName;
  productName: string;
  variantName: string | null;
  channelSku: string;
  /** Mã SKU của sản phẩm kho đã nối. */
  stockSku: string;
  ownCost: number;
  warehouseCost: number;
  /** Hai giá lệch nhau nhiều lần — hộp không tích sẵn dòng này. */
  bigGap: boolean;
}

export interface CostFromWarehousePreview {
  /** SKU sàn có giá riêng đúng bằng giá Tổng kho — chuyển sang theo kho không đổi số nào. */
  same: number;
  /** SKU sàn có giá riêng khác giá Tổng kho (cả phần chưa bày vì vượt rowLimit). */
  differ: number;
  rows: CostFromWarehouseRow[];
  rowLimit: number;
  /** SKU sàn đang bán chưa có giá vốn và CHƯA nối kho — nút không lấy giá cho chúng được, phải nối trước. */
  unlinkedNoCost: number;
  /** SKU sàn đang bán đã nối kho nhưng sản phẩm ở Tổng kho cũng chưa có giá vốn — phải nhập giá ở Tổng kho. */
  linkedNoWarehouseCost: number;
}

/** `channel` = tab sàn của trang, `shop` = "all" hoặc id gian — đúng phạm vi đang lọc. */
export function previewCostFromWarehouse(scope: { channel: SkuChannelFilter; shop: string }) {
  return apiFetch<CostFromWarehousePreview>("/api/finance/cost-prices/from-warehouse/preview", {
    method: "POST",
    body: JSON.stringify(scope),
  });
}

/** Áp: mọi SKU đang bằng giá kho + các dòng lệch giá đã tích (`applyIds`) bỏ giá riêng, theo giá Tổng kho. */
export function applyCostFromWarehouse(scope: { channel: SkuChannelFilter; shop: string }, applyIds: string[]) {
  return apiFetch<{ followedSame: number; followedDiffer: number }>("/api/finance/cost-prices/from-warehouse", {
    method: "POST",
    body: JSON.stringify({ ...scope, applyIds }),
  });
}

/** Từ khóa khớp bao nhiêu dòng trong toàn bộ gian, bỏ qua mọi bộ lọc. */
export function fetchSkuSearchCount(q: string) {
  return apiFetch<{ rows: number }>(`/api/finance/sku-products/search-count?q=${encodeURIComponent(q)}`);
}

export function fetchCatalogPending() {
  return apiFetch<{
    pending: CatalogPendingChannel[];
    /** Thiếu = máy chủ bản cũ. */
    channels?: CatalogSyncChannelState[];
  }>("/api/finance/sku-products/catalog-pending");
}

// Chủ động quét sản phẩm từ các sàn đã kết nối về hệ thống (upsert)
/**
 * Kéo danh mục từ sàn về TẦNG ĐỆM. Bỏ trống channelId để quét mọi gian hàng.
 * KHÔNG tạo sản phẩm gốc — việc đó do người dùng làm ở trang Sản phẩm.
 */
export function syncProductsFromChannels(channelId?: string) {
  return apiFetch<{
    /** true (03/11/2026) = máy chủ chỉ XIN kéo, worker kéo trong vài phút; created/updated = 0.
     *  Thiếu = máy chủ bản cũ còn kéo ngay và trả số đếm. */
    queued?: boolean;
    created: number;
    updated: number;
    /** Số SKU mới được tự điền giá vốn vì trùng mã với bảng giá / gian khác. */
    costAutoFilled?: number;
    /** Số dòng đổi khóa hiển thị theo id sàn (mã trùng thêm đuôi phân loại, 15/10/2026). */
    renamed?: number;
    perChannel: {
      channelId: string;
      channelName: ChannelName;
      shopName: string;
      scanned: number;
      created: number;
      /** Lỗi riêng của gian này (nếu có) — các gian khác vẫn quét bình thường. */
      error?: string;
      /** Kết quả xin kéo (khi queued): queued/already = đang kéo, recent = vừa kéo xong < 2',
       *  ineligible = gian chưa ủy quyền / ngủ đông. */
      outcome?: "queued" | "already" | "recent" | "ineligible";
      /** Câu phổ thông đi kèm outcome. */
      message?: string;
    }[];
  }>("/api/finance/sync-products", {
    method: "POST",
    body: JSON.stringify({ channelId }),
  });
}

export interface CostImportResult {
  updated: number;
  totalRows: number;
  errors: { row: number; message: string }[];
}

/**
 * Các mã vừa nhập giá còn nằm ở gian khác: `fillable` ô trống trên `fillShops`
 * gian điền được ngay (gọi fillSuggestedCosts(fillCodes)); `conflicting` mã có
 * gian đang mang giá KHÁC — phải sang tab Mapping để chọn.
 */
export interface CostSiblings {
  fillCodes: string[];
  fillable: number;
  fillShops: number;
  conflicting: number;
}

/** Áp một giá vốn cho nhiều SKU cùng lúc (nút "áp dụng cho mọi phân loại"). */
export function updateSkuCostPriceBulk(skuIds: string[], costPrice: number) {
  return apiFetch<{
    updated: number;
    costPrice: string;
    backfilledOrderLines: number;
    siblings?: CostSiblings | null;
  }>(
    "/api/finance/update-cost-bulk",
    {
      method: "PATCH",
      body: JSON.stringify({ sku_ids: skuIds, cost_price: costPrice }),
    }
  );
}

/**
 * Nút "Áp giá vốn cho đơn cũ": dòng hàng đã bán còn giá vốn = 0 mà SKU nay đã
 * có giá vốn → nhận giá vốn hiện tại (báo cáo lãi/lỗ, dòng tiền, ROAS hòa vốn
 * của đơn cũ tính lại theo).
 */
export function backfillCostPricesToOrders() {
  return apiFetch<{
    backfilledOrderLines: number;
    /** Dòng vẫn = 0 sau lượt này (mọi đơn). */
    remainingZeroLines: number;
    /** Trong đó: dòng không khớp SKU sàn nào của gian (mã trên đơn đã khác). */
    unmatchedZeroLines: number;
  }>(
    "/api/finance/cost-prices/backfill-orders",
    { method: "POST" }
  );
}

/** Nhập giá vốn hàng loạt từ file Excel (cột: Mã SKU, Giá vốn). */
export async function importCostPricesExcel(
  file: File
): Promise<CostImportResult> {
  const token = getToken();
  const form = new FormData();
  form.append("file", file);

  const res = await fetch(`${API_URL}/api/finance/cost-prices/import`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.json();
}

interface UpdateCostResult {
  skuId: string;
  productId: string;
  productName: string;
  costPrice: string;
  /**
   * Số dòng hàng ĐÃ BÁN được vá lại giá vốn. Đơn bán ra khi chưa nhập giá vốn
   * lưu ảnh chụp = 0; đặt giá vốn xong thì các dòng đó được tính lại để báo cáo
   * lãi/lỗ cũ hết sai.
   */
  backfilledOrderLines: number;
  siblings?: CostSiblings | null;
}

/** Mã đang là quà mà nhập giá này: số đơn 60 ngày có quà và số đơn giá vốn quà vượt doanh thu (05/11/2026). */
export interface GiftCostCheck {
  giftOrders: number;
  exceedOrders: number;
}

export function checkGiftCost(skuIds: string[], costPrice: number) {
  return apiFetch<GiftCostCheck>("/api/finance/cost-prices/gift-check", {
    method: "POST",
    body: JSON.stringify({ sku_ids: skuIds, cost_price: costPrice }),
  });
}

export function updateSkuCostPrice(skuId: string, costPrice: number) {
  return apiFetch<UpdateCostResult>("/api/finance/update-cost", {
    method: "PATCH",
    body: JSON.stringify({ sku_id: skuId, cost_price: costPrice }),
  });
}

/**
 * Đặt giá vốn theo MÃ SKU. Bảng SKU P&L gom số liệu theo mã chứ không mang theo
 * id sản phẩm gốc, nên popup nhập nhanh trên bảng đó dùng hàm này.
 */
export function updateCostPriceBySku(skuCode: string, costPrice: number) {
  return apiFetch<UpdateCostResult>("/api/finance/update-cost", {
    method: "PATCH",
    body: JSON.stringify({ sku_code: skuCode, cost_price: costPrice }),
  });
}

// ----- Mapping giá vốn (tab thứ hai của trang Cấu hình Giá vốn) -----

/** Một dòng của bảng giá tự nhập — `code` là mã SKU đầy đủ hoặc mã mẫu (tiền tố). */
export interface CostPriceRule {
  id: string;
  code: string;
  costPrice: string;
  label: string | null;
  /** Số SKU trên mọi gian mà mã này đang nhận — 0 thường là gõ sai mã. */
  matchedSkus: number;
}

export interface CostMappingTarget {
  skuId: string;
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  sku: string;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  /** Danh tính dòng trên sàn "item-model" — để tìm theo mã sản phẩm / mã phân loại sàn. */
  externalId?: string | null;
  productId: string | null;
  currentCost: number;
}

/**
 * MỘT MÃ SKU gộp trên mọi gian.
 * suggest = các gian đã có giá thống nhất một giá, còn gian trống · conflict =
 * các gian đang lệch giá · missing = chưa gian nào có giá · complete = đủ & khớp.
 */
export interface CostSkuGroup {
  code: string;
  productName: string;
  variantName: string | null;
  /** Các gian gắn mã này vào phân loại KHÁC TÊN — giao diện phải nói rõ thay vì in tên một dòng. */
  variantMixed?: boolean;
  imageUrl: string | null;
  entries: CostMappingTarget[];
  status: "suggest" | "conflict" | "missing" | "complete";
  suggestedCost: number | null;
  /** Các gian lệch giá nhưng chủ shop đã chọn "giữ nguyên, không nhắc nữa". */
  conflictDismissed: boolean;
}

export interface CostSkuGroupList {
  totals: {
    codes: number;
    suggest: number;
    conflict: number;
    missing: number;
    complete: number;
    /** Tổng số ô trống sẽ được điền nếu bấm "Điền tất cả". */
    suggestEmptySlots: number;
  };
  groups: CostSkuGroup[];
  /** Có = danh mục lớn, máy chủ đã lọc và chia trang; giao diện không lọc lại. */
  serverPaged?: {
    limit: number;
    matchedCodes: number;
    canLoadMore: boolean;
    shops: { channelId: string; channelName: ChannelName; shopName: string }[];
  };
}

export interface CostSkuGroupQuery {
  q: string;
  status: "all" | CostSkuGroup["status"];
  limit: number;
}

export interface CostMappingRow extends CostMappingTarget {
  newCost: number;
  matchedCode: string;
  matchKind: "exact" | "prefix";
  /** fill = sẽ điền ô trống · conflict = đang có giá khác */
  status: "fill" | "conflict";
}

export interface CostMappingPreview {
  counts: {
    matched: number;
    fill: number;
    same: number;
    conflict: number;
    unmatched: number;
  };
  rows: CostMappingRow[];
  /** Không khớp mã nào VÀ đang thiếu giá vốn. */
  unmatched: CostMappingTarget[];
}

export function fetchCostPriceRules() {
  return apiFetch<{ totalSkus: number; coveredSkus: number; rules: CostPriceRule[] }>(
    "/api/finance/cost-prices/rules"
  );
}

export function saveCostPriceRule(code: string, costPrice: number, label?: string | null) {
  return apiFetch<Omit<CostPriceRule, "matchedSkus">>("/api/finance/cost-prices/rules", {
    method: "PUT",
    body: JSON.stringify({ code, costPrice, label: label ?? "" }),
  });
}

export function deleteCostPriceRule(id: string) {
  return apiFetch<{ deleted: number }>(`/api/finance/cost-prices/rules/${id}`, {
    method: "DELETE",
  });
}

/** Nhập bảng giá tự nhập từ Excel (cột: Mã, Giá vốn, Ghi chú). */
export async function importCostPriceRulesExcel(
  file: File
): Promise<{ saved: number; totalRows: number; errors: { row: number; message: string }[] }> {
  const token = getToken();
  const form = new FormData();
  form.append("file", file);

  const res = await fetch(`${API_URL}/api/finance/cost-prices/rules/import`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.json();
}

export function previewCostRules() {
  return apiFetch<CostMappingPreview>("/api/finance/cost-prices/rules/preview", {
    method: "POST",
  });
}

export function applyCostRules(overwriteSkuIds: string[]) {
  return apiFetch<{ filled: number; overwritten: number; backfilledOrderLines: number }>(
    "/api/finance/cost-prices/rules/apply",
    { method: "POST", body: JSON.stringify({ overwriteSkuIds }) }
  );
}

/**
 * `channelIds` = các gian đang chọn ở tab Mapping (giá vốn theo gian): gộp,
 * đề xuất và áp giá chỉ trong các gian đó. Không truyền = mọi gian.
 */
export function fetchCostSkuGroups(channelIds?: string[], query?: CostSkuGroupQuery) {
  const p = new URLSearchParams();
  if (channelIds) p.set("channelIds", channelIds.join(","));
  if (query) {
    if (query.q) p.set("q", query.q);
    if (query.status !== "all") p.set("status", query.status);
    p.set("limit", String(query.limit));
  }
  const q = p.toString();
  return apiFetch<CostSkuGroupList>(`/api/finance/cost-prices/mapping/skus${q ? `?${q}` : ""}`);
}

/** Nút "Điền tất cả": mọi mã đã có giá ở một gian → điền ô trống ở gian khác. */
export function fillSuggestedCosts(codes?: string[], channelIds?: string[]) {
  return apiFetch<{ codes: number; filledSkus: number; backfilledOrderLines: number }>(
    "/api/finance/cost-prices/mapping/fill-suggested",
    { method: "POST", body: JSON.stringify({ codes, channelIds }) }
  );
}

/** Mã đang lệch giá giữa các gian: giữ nguyên & thôi nhắc (true) hoặc nhắc lại (false). */
export function dismissCostConflict(code: string, dismissed: boolean) {
  return apiFetch<{ code: string; dismissed: boolean }>(
    "/api/finance/cost-prices/mapping/dismiss-conflict",
    { method: "POST", body: JSON.stringify({ code, dismissed }) }
  );
}

/** Nút "Áp dụng N gian": đặt MỘT giá cho (các) mã trên các gian đang chọn (không truyền = mọi gian). */
export function setCostForSkuCodes(codes: string[], costPrice: number, channelIds?: string[]) {
  return apiFetch<{ updatedSkus: number; shops: number; backfilledOrderLines: number }>(
    "/api/finance/cost-prices/mapping/set-cost",
    { method: "POST", body: JSON.stringify({ codes, costPrice, channelIds }) }
  );
}

export function fetchFinanceAnalytics(range?: DateRange, channel?: ChannelFilterQuery) {
  return apiFetch<FinanceAnalytics>(
    withRange("/api/finance/analytics", range, channel)
  );
}

export function fetchLossOrders(range?: DateRange, channel?: ChannelFilterQuery) {
  return apiFetch<{
    analyzedCount: number;
    lossCount: number;
    warningCount: number;
    /** Tổng số dòng lỗ + thiếu giá vốn của kỳ; lớn hơn orders.length khi danh sách chạm trần listLimit. */
    listTotal?: number;
    listLimit?: number;
    /** Số đơn trong kỳ đang chờ sổ cái tính lại. */
    ledgerPending?: number;
    orders: LossOrder[];
    lossOrders: LossOrder[];
  }>(withRange("/api/finance/orders-analysis", range, channel));
}


// ----- Kênh bán & Mapping -----

/** TẦNG 1 — một GIAN HÀNG cụ thể. Một sàn có thể có nhiều gian hàng. */
/**
 * Tiến độ nạp đơn cũ của gian theo MỐC (BE services/history-cursor.ts historyProgress).
 * "none" = gian không có việc nạp theo mốc; "orders" = đang nạp đơn (đã có từ
 * `coveredFromAt` trở về sau); "fees" = đơn đủ, đang nạp phí thật; "done" = xong.
 */
export interface ChannelHistoryProgress {
  phase: "none" | "orders" | "fees" | "done";
  coveredFromAt: string | null;
  targetAt: string | null;
  /** 0–100, phần đơn đã nạp trên cả vùng cần nạp. */
  ordersPercent: number;
  /** Mốc không lùi được nữa (cần Hubsell xem). */
  stalled: boolean;
}

export interface Channel {
  id: string;
  channelName: ChannelName; // sàn: SHOPEE / LAZADA / TIKTOK / OFFLINE
  shopName: string; // tên gian hàng — thứ phân biệt 2 shop cùng sàn
  /** true = gian "Cửa hàng" của Bán tại quầy (03/12/2026) — không nối sàn, không ngắt / xóa được. */
  isPos?: boolean;
  externalShopId: string | null;
  /** Tên gian phía sàn trả về (TikTok) — chỉ có khi nối qua API thật. */
  externalShopName?: string | null;
  apiToken: string | null;
  status: string;
  feeRate: string | number;
  createdAt: string;
  /** true = đã nối API thật (OAuth, có shop_cipher); false = gian giả lập/thủ công. */
  apiConnected?: boolean;
  /** Thời điểm access_token hết hạn (ISO) — chỉ có khi nối API thật. */
  accessTokenExpireAt?: string | null;
  /** Hạn ủy quyền (ISO). Lazada app ISV: = ngày hết KỲ DỊCH VỤ 6 tháng, cần gia hạn. */
  refreshTokenExpireAt?: string | null;
  _count?: { orders: number; channelProducts: number };
  /** Số sản phẩm sàn đã khớp mã SKU về kho gốc (productId != null). */
  matchedProductCount?: number;
  /** true = gian vừa nối, worker đang kéo trọn 3 tháng đơn + đối soát (BE hạ cờ khi xong). */
  historyBackfillPending?: boolean;
  /** Tiến độ nạp đơn cũ theo mốc (lát 3.10c). Vắng ở BE đời cũ. */
  history?: ChannelHistoryProgress;
  /**
   * Ngày HẾT HẠN ỦY QUYỀN phía sàn (ISO; Shopee: thời hạn chủ shop đặt trên trang ủy
   * quyền). null = chưa hỏi được / sàn không trả.
   */
  authExpireAt?: string | null;
  /** Lỗi của lần đồng bộ đơn gần nhất (null = lần gần nhất thành công). */
  lastSyncError?: string | null;
  /**
   * Mã sàn trả khi TỪ CHỐI làm mới quyền (luật mất ủy quyền chung 27/10/2026, vd
   * "shop_no_linked" = chủ shop gỡ app). Giữ tới khi ủy quyền lại; null = chưa từng bị từ chối.
   */
  authLostReason?: string | null;
  /** Thời điểm gian chuyển sang ngắt kết nối (ISO); null khi đang nối. */
  disconnectedAt?: string | null;
  /**
   * Gian TikTok ủy quyền TRƯỚC khi app Hubsell có quyền sửa tồn (12/10/2026):
   * đẩy tồn bị sàn từ chối cho tới khi Kết nối lại. Backend cũ không trả.
   */
  needsReauth?: boolean;
  /** Tự chuẩn bị hàng (04/11/2026): thời điểm bật (ISO); null/thiếu = tắt. */
  autoArrangeEnabledAt?: string | null;
  /** Lưu vận đơn đã in (06/11/2026, docs/LUU-VAN-DON-DA-IN.md): thời điểm bật (ISO); null/thiếu = tắt. */
  labelArchiveEnabledAt?: string | null;
  /** Chủ shop này có được thấy / gạt công tắc Lưu vận đơn không (kho tệp đã cấu hình + đã mở cho shop). */
  labelArchiveAvailable?: boolean;
}

/** Bật / tắt Lưu vận đơn đã in của một gian (docs/LUU-VAN-DON-DA-IN.md). */
export function setChannelLabelArchive(id: string, enabled: boolean) {
  return apiFetch<Channel>(`/api/channels/${id}/label-archive`, {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
}

export interface SavedLabelMeta {
  /** true = phiếu nằm trong tệp gộp không tách được trang → tệp trả về gồm CẢ `count` đơn. */
  wholeBatch: boolean;
  count: number;
}

/**
 * Tải bản vận đơn Hubsell đã lưu lúc in (đơn Đang giao / Đã giao — sàn không trả phiếu nữa).
 * Lỗi (chưa có bản lưu, quá 60 ngày, gian tắt công tắc) ném ApiError kèm câu của máy chủ.
 */
export async function fetchSavedLabelPdf(orderId: string): Promise<{ blob: Blob; meta: SavedLabelMeta | null }> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/orders/${orderId}/saved-label`, {
      cache: "no-store",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError(0, networkErrorMessage(), NETWORK_BLOCKED_CODE);
  }
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  let meta: SavedLabelMeta | null = null;
  const raw = res.headers.get("X-Hubsell-Saved-Label");
  if (raw) {
    try {
      meta = JSON.parse(atob(raw));
    } catch {
      meta = null;
    }
  }
  return { blob: await res.blob(), meta };
}

/** Bật / tắt tự chuẩn bị hàng của một gian (docs/TU-CHUAN-BI-HANG.md). */
export function setChannelAutoArrange(id: string, enabled: boolean) {
  return apiFetch<Channel>(`/api/channels/${id}/auto-arrange`, {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
}

/** TẦNG 2 — một sản phẩm thô kéo từ gian hàng về. */
export interface ChannelProduct {
  id: string;
  channelSku: string;
  productName: string; // tên trên sàn
  variantName: string | null;
  price: string | number;
  imageUrl: string | null;
  status: "ACTIVE" | "DELISTED";
  lastSyncedAt: string | null;
  createdAt: string;
  /** ID sản phẩm phía sàn (TikTok 17…, Shopee item_id, Lazada item_id); null khi sàn chưa cấp. */
  externalId?: string | null;
  /** null = CHƯA liên kết về kho gốc */
  productId: string | null;
  /** Tồn trên sàn ở lần đồng bộ gần nhất — null = sàn không trả số. */
  channelStock?: number | null;
  /** Khách "Bỏ qua" (05/11/2026): không quản tồn món này — ra khỏi hàng đợi Cần nối. */
  ignoredAt?: string | null;
  /**
   * Công tắc đồng bộ tồn của RIÊNG phân loại này (06/11/2026): null = theo công tắc của gian;
   * true / false = khách bật / tắt riêng. Trạng thái thật: lib isStockSyncOn().
   */
  stockSyncEnabled?: boolean | null;
  channel: { id: string; channelName: ChannelName; shopName: string; stockSyncEnabled?: boolean };
  product: {
    id: string;
    skuCode: string;
    productName: string;
    quantityInStock: number;
    /** "Có thể bán" = tồn − đang giữ − tồn an toàn (được âm từ 23/12/2026). */
    availableToSell?: number;
  } | null;
  /** Số sàn sẽ nhận cho CHÍNH phân loại này khi bật đồng bộ tồn (không âm; gồm phần gian đang giữ cho Flash Sale). */
  expectedChannelStock?: number | null;
}

/**
 * Bật / tắt đồng bộ tồn cho từng phân loại đã nối (ghi đè riêng lên công tắc của gian).
 * Bật → `queued` = số việc đẩy tồn vừa xếp; tắt → `dropped` = số việc đẩy tự động đang chờ đã rút.
 */
export function setChannelProductsStockSync(channelProductIds: string[], enabled: boolean) {
  return apiFetch<{ updated: number; enabled: boolean; queued: number; dropped: number }>("/api/mappings/stock-sync", {
    method: "POST",
    body: JSON.stringify({ channelProductIds, enabled }),
  });
}

/** Mỗi gian: số phân loại đã nối và số đang bật đồng bộ tồn. */
export interface StockSyncChannelSummary {
  channelId: string;
  linked: number;
  enabled: number;
}

export function fetchStockSyncSummary() {
  return apiFetch<{ channels: StockSyncChannelSummary[] }>("/api/mappings/stock-sync/summary");
}

/** Nhóm hàng đợi theo SẢN PHẨM sàn (05/11/2026, docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md mục 5). */
export type ChannelProductBucket = "queue" | "linked" | "syncOff" | "delisted" | "ignored";

export interface ChannelProductListResponse {
  items: ChannelProduct[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  counts: { all: number; linked: number; unlinked: number; active?: number; delisted?: number };
  /** Đếm theo SẢN PHẨM sàn cho 4 nhóm — chỉ có khi gọi kèm `bucket`. */
  buckets?: Record<ChannelProductBucket, number> | null;
}

/**
 * Danh sách gian. `withCounts` chỉ cho trang Kênh bán (cần `_count` + `matchedProductCount`);
 * mọi nơi khác (banner, bộ lọc kênh, prefetch…) KHÔNG đếm — backend bỏ phép gom cả
 * bảng Order/ChannelProduct 3–10 s mỗi lượt (28/10/2026).
 */
export function fetchChannels(opts?: { withCounts?: boolean }) {
  return apiFetch<Channel[]>(opts?.withCounts ? "/api/channels?withCounts=1" : "/api/channels");
}

/** Kết nối thêm một gian hàng. Cùng một sàn có thể kết nối nhiều gian. */
export function connectChannel(channelName: ChannelName, shopName?: string) {
  return apiFetch<Channel>("/api/channels", {
    method: "POST",
    body: JSON.stringify({ channelName, shopName }),
  });
}

/**
 * Lấy URL trang uỷ quyền TikTok Shop + state (chống CSRF). FE lưu state rồi
 * chuyển hướng người dùng sang `url`. TikTok sẽ redirect về trang callback.
 */
export function getTiktokAuthUrl() {
  return apiFetch<{ url: string; state: string }>("/api/channels/tiktok/auth-url");
}

/**
 * Lấy URL trang uỷ quyền Shopee. FE chỉ việc chuyển hướng sang `url`; danh tính
 * chủ shop đã được nhét vào `state` phía backend nên callback (route backend) tự
 * biết kết nối cho ai rồi redirect về `/channels?shopee=connected|error`.
 * `reconnectChannelId` (luồng Kết nối lại): gian đích được ký vào state để
 * callback đối chiếu shop_id — đăng nhập sai tài khoản Shopee sẽ báo lỗi rõ.
 */
export function getShopeeAuthUrl(reconnectChannelId?: string) {
  const qs = reconnectChannelId
    ? `?channelId=${encodeURIComponent(reconnectChannelId)}`
    : "";
  return apiFetch<{ url: string }>(`/api/channels/shopee/auth-url${qs}`);
}

/** Gian Shopee vừa kết nối (không chứa token). */
export interface ShopeeConnectedChannel {
  id: string;
  channelName: ChannelName;
  shopName: string;
  externalShopId: string | null;
  status: string;
  /** true = gian vừa tạo; false = gian đã có. Thiếu = backend bản cũ. */
  isNew?: boolean;
}

/**
 * Đổi CODE + SHOP_ID uỷ quyền Shopee lấy token + lưu gian hàng. Dành cho dev
 * local: callback đăng ký trên Console là backend Render, Render bật code về
 * FE local (?shopee=code&code=&shop_id=) rồi FE gọi vào đây — danh tính chủ
 * shop lấy từ JWT đăng nhập nên không cần state.
 */
export function connectShopeeCode(
  code: string,
  shopId: string,
  reconnectChannelId?: string
) {
  return apiFetch<{ message: string; channel: ShopeeConnectedChannel }>(
    "/api/channels/shopee/connect",
    {
      method: "POST",
      body: JSON.stringify({ code, shopId, channelId: reconnectChannelId }),
    }
  );
}

// ---------- Hubsell Ads — app Ads Service riêng trên Shopee (10/09/2026) ----------
//
// Shopee cấp quyền theo từng app; app chính mất Ads API khi lên ISV nên gian
// phải ủy quyền THÊM cho app "Hubsell Ads". Token nằm bảng riêng phía backend,
// không đụng token app chính của gian. Backend chưa bật (required=false) thì
// FE không hiện gì — Trợ lý chạy bằng app chính như cũ.

export interface HubsellAdsLinkStatus {
  app: "Hubsell Ads";
  /** false = backend chưa bật app Ads riêng → không cần ủy quyền thêm. */
  required: boolean;
  status: "ACTIVE" | "DISCONNECTED" | "NOT_LINKED";
  externalShopId: string | null;
  linkedAt: string | null;
  refreshTokenExpireAt: string | null;
}

/** URL trang ủy quyền Shopee cho app Hubsell Ads — link hết hạn ~5', xin lúc bấm. */
export function getHubsellAdsAuthUrl(channelId: string) {
  return apiFetch<{ url: string }>(
    `/api/hubsell-ads/auth-url?channelId=${encodeURIComponent(channelId)}`
  );
}

/** Dev local: đổi code + shop_id Render bật về (?hubsell_ads=code) lấy token Hubsell Ads. */
export function connectHubsellAdsCode(code: string, shopId: string, channelId: string) {
  return apiFetch<{ message: string; link: { channelId: string; shopName: string } }>(
    "/api/hubsell-ads/connect",
    { method: "POST", body: JSON.stringify({ code, shopId, channelId }) }
  );
}

export function unlinkHubsellAds(channelId: string) {
  return apiFetch<{ message: string }>(
    `/api/hubsell-ads/link?channelId=${encodeURIComponent(channelId)}`,
    { method: "DELETE" }
  );
}

// ---------- TikTok Ads — tài khoản quảng cáo TikTok Marketing API (GMV Max, 17/09/2026) ----------
//
// Hệ riêng của TikTok: thứ được ủy quyền là TÀI KHOẢN QUẢNG CÁO, không phải gian.
// Một tài khoản quảng cáo có thể chạy cho nhiều shop của nhiều seller (người chạy
// thuê) — backend tự dò và CHỈ nối gian TikTok của chính chủ shop này.

/** Trạng thái kết nối quảng cáo của gian ĐANG XEM (trả kèm trong TiktokAdsDashboard.link). */
export interface TiktokAdsLinkStatus {
  linked: boolean;
  /** REVOKED = token chết (bị hủy ủy quyền); NO_ACCESS = tài khoản quảng cáo mất quyền shop. */
  status: "ACTIVE" | "NO_ACCESS" | "REVOKED" | null;
  advertiserName: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

/** invite=true: link sống 7 ngày để gửi cho người giữ tài khoản quảng cáo (chạy thuê). */
export function getTiktokAdsAuthUrl(channelId: string, invite = false) {
  const qs = new URLSearchParams({ channelId, ...(invite ? { invite: "1" } : {}) });
  return apiFetch<{ url: string }>(`/api/tiktok-ads/auth-url?${qs.toString()}`);
}

/** Gỡ kết nối tài khoản quảng cáo của MỘT gian. Số liệu, cấu hình, sổ lệnh cũ được giữ; chiến dịch đang Tự loại thật về Diễn tập. */
export function unlinkTiktokAds(channelId: string) {
  return apiFetch<{ message: string; liveRulesDowngraded: number }>(`/api/tiktok-ads/link?channelId=${encodeURIComponent(channelId)}`, {
    method: "DELETE",
  });
}

export interface TiktokAdsConnectResult {
  kind: "self" | "invite";
  /** Gian mà chủ shop bấm nút Kết nối — kết quả nói về đúng gian này. */
  target: { shopName: string; linked: boolean; reason: string | null } | null;
  linked: { channelId: string; shopName: string; advertiserName: string }[];
  skipped: { shopName: string; reason: string }[];
}

/** Trang /ads/tiktok/callback gọi — công khai, danh tính chủ shop nằm trong state đã ký. */
export function connectTiktokAds(authCode: string, state: string) {
  return apiFetch<TiktokAdsConnectResult>("/api/auth/tiktok-ads/connect", {
    method: "POST",
    body: JSON.stringify({ authCode, state }),
  });
}

export interface TiktokAdsCampaignRow {
  id: string;
  campaignId: string;
  name: string;
  /** ongoing = đang chạy; paused = tắt trên TikTok; ended = TikTok không còn liệt kê (đã xóa / hết hạn). */
  status: "ongoing" | "paused" | "ended" | string;
  /** true = LIVE GMV Max (quảng cáo phiên live): có chi phí/đơn/doanh thu theo ngày, KHÔNG soi video / luật tự động. Vắng = backend cũ. */
  live?: boolean;
  /** target_roi = đặt ROI mục tiêu; max_delivery = phân phối tối đa; "" = chưa biết (chiến dịch chưa tiêu tiền, chỉ có từ danh sách). */
  biddingMethod: string;
  /** Lúc Hubsell thấy chiến dịch chuyển sang Phân phối tối đa (ISO); null = ROI mục tiêu. Vắng = backend cũ. */
  maxDeliverySince?: string | null;
  /** true = chiến dịch Doanh số thuần: TikTok trừ phí thẳng vào đơn giao được, không trừ số dư quảng cáo. */
  perOrderBilling?: boolean;
  roasTarget: number | null;
  budget: number;
  spend: number;
  orders: number;
  gmv: number;
  roi: number | null;
  costPerOrder: number | null;
  belowTarget: boolean;
  /** ROI hòa vốn của chiến dịch (null = backend chưa tính được gì). */
  breakeven: TiktokAdsBreakeven | null;
  /** Loại video tự động của chiến dịch; null = chưa cấu hình (Tắt). */
  auto: TiktokAdsAutoStatus | null;
  /** Nhận định (campaign-advice.ts) — cùng bộ với trang chiến dịch. Vắng = backend cũ. */
  advice?: TiktokAdsCampaignAdvice | null;
  /** Lãi/lỗ ước tính kỳ xem = doanh thu × biên lãi trước quảng cáo − chi phí; null = chưa có biên lãi. Vắng = backend cũ. */
  estProfit?: number | null;
  /**
   * Loại tiền của tài khoản quảng cáo chạy chiến dịch ("USD", "GBP"…). Vắng hoặc "VND" = tiền Việt. Chiến dịch ngoại tệ:
   * `spend` / `gmv` / `budget` ở trên ĐÃ đổi sang đồng, ba trường *Orig giữ số nguyên tệ sàn báo để khách đối chiếu Ads Manager.
   */
  currency?: string;
  spendOrig?: number;
  gmvOrig?: number;
  budgetOrig?: number;
}

/** auto = giá bán Vietcombank của từng ngày tiêu tiền; fixed = một tỷ giá khách tự nhập, dùng cho mọi ngày. */
export type TiktokAdsFxMode = "auto" | "fixed";

/** Một tài khoản quảng cáo ngoại tệ của gian + cài đặt tỷ giá Hubsell đang dùng để đổi sang đồng. */
export interface TiktokAdsFxAccount {
  advertiserName: string;
  currency: string;
  mode: TiktokAdsFxMode;
  /** Tỷ giá khách tự nhập (đồng cho 1 đơn vị ngoại tệ); null khi chưa từng nhập. */
  fixedRate: number | null;
  /** Giá bán Vietcombank của ngày `rateDate` (đồng cho 1 đơn vị ngoại tệ, chưa cộng phí nạp). */
  rate: number;
  /** YYYY-MM-DD — ngày gần nhất có tỷ giá. */
  rateDate: string;
  /** Phí nạp khách tự khai (%), chỉ cộng vào chi phí. */
  feePct: number;
  /** Tỷ giá đang áp dụng cho ngày gần nhất, ĐÃ gồm phí nạp. */
  effectiveRate: number;
  /** Tổng chi phí nguyên tệ của kỳ đang xem. */
  spendOrig: number;
  /** Từng ngày của kỳ đang xem: nguyên tệ sàn báo, tỷ giá + phí đã dùng, chi phí sau quy đổi (đồng). */
  days?: { date: string; spendOrig: number; rate: number; feePct: number; spend: number }[];
}

export type TiktokAdsAutoMode = "off" | "dry_run" | "live";

/** Trạng thái tự động của một chiến dịch: chế độ + lượt xét gần nhất. */
export interface TiktokAdsAutoStatus {
  mode: TiktokAdsAutoMode;
  lastRunOn: string | null;
  /** Chế độ của CHÍNH lượt chấm gần nhất — khác `mode` khi khách vừa đổi chế độ sau lượt đó. */
  lastRunMode?: "dry_run" | "live" | null;
  lastRunSummary: string | null;
  lastRunExclude: number;
  lastRunSkipped: string | null;
  lastRunError: string | null;
}

/**
 * ROI HÒA VỐN GMV Max = 1 ÷ biên lãi TRƯỚC quảng cáo, CHỈ trên đơn đã có kết cục cuối (đã đối soát thật:
 * giao thành công / hoàn xong — 60 ngày gần nhất); đã cộng ngược phí quảng cáo GMV Max TikTok trừ trong đơn (không gồm voucher); đơn hủy
 * cùng lứa vẫn nằm trong doanh thu như cách TikTok đếm.
 */
export interface TiktokAdsBreakeven {
  /** null = chưa tính được, hoặc biên lãi ≤ 0 (xem negativeMargin). */
  roi: number | null;
  /** true = mức hòa vốn của chiến dịch Doanh số thuần (phí trừ trong đơn). Vắng = backend cũ. */
  perOrderBilling?: boolean;
  margin: number | null;
  /** Bán đã lỗ trước cả quảng cáo. */
  negativeMargin: boolean;
  /** campaign = biên lãi riêng SKU của chiến dịch; shop = mượn biên lãi toàn gian; product = riêng một sản phẩm (tab Hòa vốn sản phẩm). */
  source: "campaign" | "shop" | "product" | null;
  /** Đơn ĐÃ ĐỐI SOÁT góp vào phép tính. */
  orders: number;
  /** Đơn hủy cùng lứa nằm trong mẫu số. */
  cancelledOrders: number;
  /** Đơn chưa có kết cục cuối (đang giao / chờ đối soát / đang hoàn) bị để ngoài. */
  pendingOrders: number;
  /** % doanh thu tính được: vừa có giá vốn, vừa nối đúng sản phẩm bằng id (28/10/2026 gồm cả phần unlinkedRevenue). */
  costCoveragePct: number | null;
  /** Số đơn đứng ngoài hòa vốn vì giá vốn quà cao hơn doanh thu đơn (05/11/2026). */
  suspectGiftOrders: number;
  /** Doanh thu đã chốt của dòng đơn chưa nối được sản phẩm bằng id (chỉ khớp mã) — phần "chưa tính được" của độ phủ. */
  unlinkedRevenue: number;
}

export const TIKTOK_AUTO_MODE_LABEL: Record<TiktokAdsAutoMode, string> = {
  off: "Tắt",
  dry_run: "Diễn tập",
  live: "Tự loại thật",
};

export interface TiktokAdsDashboard {
  /** false = backend chưa đặt TIKTOK_ADS_* → trang hiện "sắp ra mắt". */
  configured: boolean;
  channels: {
    id: string;
    shopName: string;
    /** null = gian chưa nối quảng cáo; problem = lý do khi kết nối hỏng. */
    ads: { status: "ACTIVE" | "NO_ACCESS" | "REVOKED"; advertiserName: string; problem: string | null } | null;
  }[];
  selectedChannelId: string | null;
  /** Khoảng ngày backend thực sự dùng (YYYY-MM-DD, lịch VN). */
  from: string;
  to: string;
  /** Ngày sớm nhất Hubsell có số quảng cáo của gian (null = chưa kéo được ngày nào). */
  dataFrom: string | null;
  /** ROI hòa vốn toàn gian (30 ngày). */
  breakeven: TiktokAdsBreakeven | null;
  link: TiktokAdsLinkStatus | null;
  summary: {
    spend: number;
    orders: number;
    gmv: number;
    roi: number | null;
    costPerOrder: number | null;
    liveCampaigns: number;
    belowTargetCount: number;
    /** Tổng lãi/lỗ ước tính của các chiến dịch đã có biên lãi; null = cả gian chưa có. Vắng = backend cũ. */
    estProfit?: number | null;
  } | null;
  campaigns: TiktokAdsCampaignRow[];
  /** Tài khoản quảng cáo ngoại tệ của gian. Vắng / rỗng = gian chỉ tiêu tiền Việt. */
  fx?: TiktokAdsFxAccount[];
  series: { date: string; spend: number; gmv: number; orders: number }[];
  adsRefreshing: boolean;
  adsSyncedAt: string | null;
  /** Lãi tối thiểu muốn giữ sau quảng cáo (đ / 100đ doanh thu) — sàn để gợi ý hạ ROI mục tiêu dừng lại. Vắng = backend cũ. */
  minKeepPer100?: number;
}

/** Lưu lãi tối thiểu muốn giữ sau quảng cáo của gian TikTok (đ / 100đ doanh thu, 0 ≤ x < 100). */
export function saveTiktokAdsProfitConfig(channelId: string, minKeepPer100: number) {
  return apiFetch<{ message: string; minKeepPer100: number }>(`/api/quang-cao/tiktok/profit-config`, {
    method: "PUT",
    body: JSON.stringify({ channelId, minKeepPer100 }),
  });
}

/** Lưu cài đặt tỷ giá của tài khoản quảng cáo ngoại tệ của gian: cách lấy tỷ giá + phí nạp (0 ≤ x ≤ 30 %). */
export function saveTiktokAdsFxConfig(
  channelId: string,
  currency: string,
  config: { mode: TiktokAdsFxMode; fixedRate: number | null; feePct: number }
) {
  return apiFetch<{ message: string }>(`/api/quang-cao/tiktok/fx-config`, {
    method: "PUT",
    body: JSON.stringify({ channelId, currency, ...config }),
  });
}

export function fetchTiktokAdsDashboard(params: { channelId?: string; from: string; to: string }) {
  const qs = new URLSearchParams({ from: params.from, to: params.to });
  if (params.channelId) qs.set("channelId", params.channelId);
  const q = qs.toString();
  return apiFetch<TiktokAdsDashboard>(`/api/quang-cao/tiktok${q ? `?${q}` : ""}`);
}

export interface TiktokAdsVideoRow {
  spuId: string;
  videoId: string;
  deliveryStatus: string;
  cost: number;
  orders: number;
  gmv: number;
  impressions: number;
  clicks: number;
  /** Tỷ lệ bấm quảng cáo, đơn vị % (1.92 = 1,92%). */
  ctr: number;
  /** Tỷ lệ chuyển đổi sau bấm, đơn vị %. */
  cvr: number;
  roi: number | null;
  noOrder: boolean;
  /** Đã bị loại khỏi chiến dịch (khôi phục được). */
  excluded: boolean;
  /** Lệnh vừa gửi, TikTok chưa áp dụng xong (~20 phút). */
  pending: "REMOVE" | "ADD" | null;
  /** Kết luận lượt xét tự động gần nhất (null = chưa xét). */
  auto: { verdict: TiktokAdsAutoVerdict; reason: string; on: string; graduatedOn: string } | null;
}

export type TiktokAdsAutoVerdict = "learning" | "protected" | "insufficient" | "exclude" | "grace" | "flag" | "healthy";

export interface TiktokAdsVideoActionLog {
  id: string;
  /** config_change KHÔNG phải lệnh video: nhật ký đổi thông số của cấu hình tự động loại — grounds là từng dòng "Tên ô: X → Y". */
  action: "exclude_video" | "restore_video" | "config_change";
  /** dry_run = lệnh diễn tập của Trợ lý (PLANNED, chưa gọi sàn). */
  mode: "dry_run" | "live";
  /** SENDING = đã ghi sổ + gửi lệnh nhưng chưa xác nhận được kết quả (A3); lượt chấm kế tiếp đối chiếu rồi chốt. */
  status: "SUCCESS" | "FAILED" | "PLANNED" | "SENDING";
  error: string | null;
  /** manual = chủ shop tự bấm; auto = Trợ lý tự động (căn cứ ở grounds). */
  source: "manual" | "auto";
  /** Từng video của lệnh + ghi chú số liệu lúc thao tác ("chi 90.377đ · 0 đơn"). */
  videos: { videoId: string; note: string }[];
  grounds: string[];
  createdAt: string;
}

export interface TiktokAdsCampaignAdvice {
  kind:
    | "paused"
    | "no_spend"
    | "learning" // 15/10: mới bật, chưa đủ 3 ngày trọn
    | "no_delivery" // 15/10: ≥ 3 ngày trọn, 0 đơn, tiêu < 20% ngân sách → hạ ROI một nấc
    | "no_orders" // 15/10: ≥ 3 ngày trọn, 0 đơn, đã tiêu tiền thật → tạm dừng
    | "no_breakeven"
    | "losing"
    | "target_below"
    | "budget_capped"
    | "target_binding"
    | "target_watching"
    | "target_hold"
    | "max_delivery_learning" // 08/11: Phân phối tối đa < 3 ngày trọn → chưa kết luận, nhắc hẹn ngày kết thúc
    | "max_delivery_review" // 08/11: Phân phối tối đa ≥ 5 ngày trọn vẫn lãi → khách tự quyết quay về ROI mục tiêu / đẩy tiếp
    | "healthy";
  label: string;
  /** Dữ kiện, mỗi ý một dòng. Vắng = backend cũ (chỉ có `text`). */
  points?: string[];
  /** Kết luận + việc nên làm, in riêng sau các dữ kiện. Vắng = backend cũ. */
  conclusion?: string;
  text: string;
  tone: "warn" | "info" | "ok" | "muted";
  /** % ngân sách ngày đang dùng (trung bình những ngày trọn có tiêu tiền); null = không tính được. */
  budgetUsedPct: number | null;
  /** Lãi sau quảng cáo trên mỗi 100đ doanh thu ở ROI thực; null = chưa có hòa vốn tin được. */
  keepPer100: number | null;
  editInSellerCenter: boolean;
  /** target_binding: nấc ROI mục tiêu nên hạ xuống (giảm 10%, không dưới sàn an toàn). Vắng = backend cũ. */
  nextTarget?: number | null;
  /** target_binding: lãi / 100đ doanh thu nếu ROI về đúng nextTarget. */
  keepAtNextTarget?: number | null;
  /** Sàn không hạ mục tiêu xuống dưới (giữ lãi mong muốn, không dưới hòa vốn); null = chưa có hòa vốn / biên không đủ. */
  safeTarget?: number | null;
  /** Lãi mong muốn (đ/100đ) đã dùng để tính safeTarget. */
  minKeepPer100?: number;
  /** target_watching: còn bao nhiêu giờ theo dõi sau lần đổi mục tiêu gần nhất. Vắng = backend cũ. */
  watchHoursLeft?: number | null;
  /** budget_capped: ngân sách ngày nên nâng lên (+30%). Vắng = backend cũ. */
  nextBudget?: number | null;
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
    /** Lúc Hubsell thấy chiến dịch chuyển sang Phân phối tối đa (ISO); null = ROI mục tiêu. Vắng = backend cũ. */
    maxDeliverySince?: string | null;
  /** true = chiến dịch Doanh số thuần: TikTok trừ phí thẳng vào đơn giao được, không trừ số dư quảng cáo. */
  perOrderBilling?: boolean;
    /** true = lệnh loại / khôi phục gần nhất bị TikTok từ chối vì chiến dịch để chế độ tự chọn video. Vắng = backend cũ. */
    videoSelectionCustom?: boolean;
    /** Lời giải thích + việc khách cần làm (chỉ có khi videoSelectionCustom). */
    videoSelectionHelp?: string | null;
    roasTarget: number | null;
    /** Cộng dồn khoảng ngày đang xem (từ tầng sản phẩm của báo cáo). */
    spend: number;
    orders: number;
    gmv: number;
    auto: TiktokAdsAutoStatus | null;
    breakeven: TiktokAdsBreakeven | null;
    /** Lãi/lỗ ước tính kỳ xem (cùng công thức cột ở Tổng quan). Vắng = backend cũ. */
    estProfit?: number | null;
    /** Ngân sách ngày; 0 = không rõ / không giới hạn. */
    budget: number;
    /** Chẩn đoán + việc nên làm (backend campaign-advice.ts). Khách tự sửa trong Seller Center — API không sửa được chiến dịch. */
    advice: TiktokAdsCampaignAdvice;
  };
  /** Khoảng ngày backend đã dùng (YYYY-MM-DD, đã kẹp ≤ hôm nay). */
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

/** Soi SỐNG từ TikTok (2–3 call) — không có trong DB, mở hộp mới gọi. */
export function fetchTiktokAdsCampaignVideos(campaignRowId: string, range: { from: string; to: string }) {
  return apiFetch<TiktokAdsCampaignVideos>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/videos?from=${range.from}&to=${range.to}`
  );
}

/** Một trang lịch sử loại / khôi phục (đọc DB, không gọi TikTok). `total` = cả sổ, để ghi "Tải thêm N lệnh". */
export interface TiktokAdsVideoHistoryPage {
  items: TiktokAdsVideoActionLog[];
  /** Chuỗi mờ cho trang kế; null = hết sổ. */
  nextCursor: string | null;
  total: number;
}

/** Tab Lịch sử chia trang (24/10/2026) — payload /videos chỉ mang 10 lệnh mới nhất. */
export function fetchTiktokAdsVideoHistory(campaignRowId: string, cursor?: string | null) {
  const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiFetch<TiktokAdsVideoHistoryPage>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/videos/history${q}`
  );
}

/** LOẠI (REMOVE) / KHÔI PHỤC (ADD) video khỏi chiến dịch — lệnh ghi lên TikTok, chỉ chủ shop. */
export function sendTiktokAdsVideoAction(
  campaignRowId: string,
  action: "REMOVE" | "ADD",
  items: { videoId: string; spuId: string; cost: number; orders: number }[]
) {
  return apiFetch<{ ok: true; count: number; message: string }>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/videos/action`,
    { method: "POST", body: JSON.stringify({ action, items }) }
  );
}

export interface TiktokVideoMeta {
  videoId: string;
  /** @handle kênh đăng (không kèm @). */
  author: string;
  authorName: string;
  caption: string;
  thumbnailUrl: string;
}

/** Ảnh bìa + kênh + caption cho video của trang đang xem (≤24 id). Thiếu id = TikTok không cho. */
export function fetchTiktokVideoMeta(videoIds: string[]) {
  return apiFetch<{ items: Record<string, TiktokVideoMeta> }>(
    `/api/quang-cao/tiktok/video-meta?ids=${videoIds.join(",")}`
  );
}

export function requestTiktokAdsRefresh(channelId: string) {
  return apiFetch<AdsRefreshResult>("/api/quang-cao/tiktok/refresh", {
    method: "POST",
    body: JSON.stringify({ channelId }),
  });
}

// ---------- HÒA VỐN TỪNG SẢN PHẨM (từ Lãi/Lỗ thực hiện, chỉ đơn đã đối soát — không gọi TikTok) ----------

export type TiktokProductBreakevenVerdict = "ok" | "target_below" | "low_sample" | "loss" | "no_cost" | "no_settled";

export interface TiktokProductRunAdvice {
  tier: "run" | "test" | "not_yet";
  label: string;
  tone: "warn" | "info" | "ok";
  /** Dữ kiện nền: biên lãi, hòa vốn, ROI mục tiêu đề xuất. */
  points: string[];
  /** Căn cứ của kết luận: từng điều kiện đạt hay không, kèm số thật + mốc so sánh. Vắng = backend cũ. */
  checks?: { key: "feasible" | "pace" | "stock"; title: string; status: "pass" | "caution" | "block" | "unknown"; text: string }[];
  conclusion: string;
  text: string;
  /** ROI mục tiêu KHỞI ĐIỂM = max(sàn giữ lãi, ROI gian 30 ngày × 0,9) (15/10/2026; trước đó = hòa vốn × 1,1). */
  suggestedRoi: number;
  /** Sàn giữ lãi: không đặt ROI mục tiêu dưới mức này. Vắng = backend cũ. */
  floorRoi?: number;
  minKeepPer100?: number;
  /** ROI GMV Max của gian 30 ngày làm mốc; null = chưa có số. */
  anchorRoi?: number | null;
  /** Biên lãi các sản phẩm đang quảng cáo dùng để quy mốc về biên của sản phẩm; null = không quy. */
  anchorMargin?: number | null;
  /** Mốc đã quy về biên của sản phẩm (ROI gian × biên đang quảng cáo ÷ biên sản phẩm). */
  scaledAnchorRoi?: number | null;
  /** Ngân sách ngày đề xuất (công thức TikTok 2 × GMV ÷ ROI, đã chặn trần); null khi Chưa nên. Vắng = backend cũ. */
  budget?: { daily: number; byTiktok: number | null; note: string } | null;
}

export interface TiktokProductBreakevenRow {
  productId: string;
  name: string;
  imageUrl: string | null;
  skuCount: number;
  /** Doanh thu đã có kết cục cuối và có giá vốn (mẫu số của biên lãi). */
  revenue: number;
  /** Lãi trước quảng cáo trên phần doanh thu đó (đã cộng ngược phí GMV Max). */
  profitBeforeAds: number;
  /** Doanh thu đã đối soát nhưng THIẾU giá vốn — không vào phép tính. */
  missingCostRevenue: number;
  /** Đà bán: số sản phẩm bán ra (mọi đơn đặt trừ hủy) 7 và 30 ngày gần nhất. */
  units7d: number;
  units30d: number;
  /** Tồn trên sàn cộng các phân loại; null = Hubsell chưa đọc được tồn. */
  stock: number | null;
  breakeven: TiktokAdsBreakeven;
  /** Chiến dịch GMV Max đang chứa sản phẩm — chiến dịch đang chạy đứng trước. */
  campaigns: { id: string; name: string; status: string; roasTarget: number | null }[];
  verdict: TiktokProductBreakevenVerdict;
  reason: string;
  /** Sản phẩm CHƯA chạy quảng cáo + hòa vốn đã tin được → Nên chạy / Chạy thử / Chưa nên (backend product-run-advice.ts). Vắng = backend cũ. */
  runAdvice?: TiktokProductRunAdvice | null;
}

export interface TiktokProductBreakevenData {
  channels: { id: string; shopName: string }[];
  selectedChannelId: string | null;
  windowDays: number;
  /** Dưới số đơn đã đối soát này thì con số chỉ để tham khảo. */
  minOrders: number;
  minCoveragePct: number;
  shop: TiktokAdsBreakeven | null;
  products: TiktokProductBreakevenRow[];
}

/** ROI quảng cáo THẬT của từng sản phẩm (30 ngày, cộng các chiến dịch đang chạy) — gọi TikTok nên tách khỏi bảng hòa vốn. */
export interface TiktokProductAdsData {
  /** false = gian chưa nối tài khoản quảng cáo → không có số. */
  linked: boolean;
  from: string;
  to: string;
  campaigns: number;
  /** productId → số quảng cáo. Doanh thu GMV Max gồm cả đơn tự nhiên của sản phẩm. */
  products: Record<
    string,
    {
      cost: number;
      orders: number;
      gmv: number;
      roi: number | null;
      /** Chẩn đoán của sản phẩm ĐANG CHẠY — cùng bộ với trang chiến dịch (backend campaign-advice.ts). Vắng = backend cũ / chưa tính được. */
      advice?: TiktokAdsCampaignAdvice | null;
      /** Chiến dịch tiêu nhiều nhất cho sản phẩm (mục tiêu + ngân sách của nó được đem ra chẩn đoán). */
      adviceCampaign?: string;
    }
  >;
}

export function fetchTiktokProductAds(channelId?: string) {
  const qs = channelId ? `?channelId=${encodeURIComponent(channelId)}` : "";
  return apiFetch<TiktokProductAdsData>(`/api/quang-cao/tiktok/product-breakeven/ads${qs}`);
}

export function fetchTiktokProductBreakeven(channelId?: string) {
  const qs = channelId ? `?channelId=${encodeURIComponent(channelId)}` : "";
  return apiFetch<TiktokProductBreakevenData>(`/api/quang-cao/tiktok/product-breakeven${qs}`);
}

// ---------- LOẠI VIDEO TỰ ĐỘNG (cấu hình theo từng chiến dịch) ----------

export interface TiktokAdsAutoConfig {
  roiTarget: number;
  windowDays: number;
  /** Mức loại ROI tính theo % của mục tiêu ("pct") hay theo ROI hòa vốn của chiến dịch ("breakeven"). */
  hardBasis: "pct" | "breakeven";
  /** Công tắc từng luật — tắt là không xét, số bên cạnh giữ nguyên. */
  ruleNoOrderOn: boolean;
  ruleLowRoiOn: boolean;
  ruleCpaOn: boolean;
  graceOn: boolean;
  minSpend: number;
  spendNoOrder: number;
  roiHardPct: number;
  maxCpa: number | null;
  graceMinOrders: number;
  graceDays: number;
  maxExcludePerDay: number;
  minOrderingVideosKeep: number;
}

export interface TiktokAdsAutoRule {
  /** false = chiến dịch chưa có dòng cấu hình → config là mặc định gợi ý. */
  configured: boolean;
  mode: TiktokAdsAutoMode;
  config: TiktokAdsAutoConfig;
  roasTarget: number | null;
  /** ROI hòa vốn của chiến dịch — popup nhắc khi ngưỡng đặt dưới mốc này. */
  breakeven: TiktokAdsBreakeven | null;
  /** "" = hòa vốn đủ tin để làm mức loại; có chữ = lý do lượt chấm sẽ tạm rơi về % mục tiêu. */
  breakevenUnusable: string;
  status: TiktokAdsAutoStatus | null;
  lastRun: Record<string, unknown> | null;
  /** Cấu hình mà lượt chấm thật gần nhất đã dùng; null = chưa có lượt nào ghi lại. Tự loại thật chỉ bật được với đúng cấu hình này. */
  rehearsedConfig: TiktokAdsAutoConfig | null;
  others: { id: string; name: string; status: string; mode: TiktokAdsAutoMode }[];
}

export function fetchTiktokAdsAutoRule(campaignRowId: string) {
  return apiFetch<TiktokAdsAutoRule>(`/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/auto-rule`);
}

export function saveTiktokAdsAutoRule(
  campaignRowId: string,
  /** skipRehearsal: khách đã thấy cảnh báo "cấu hình chưa diễn tập" và tự bấm bỏ qua → máy chạy theo số mới. */
  body: { mode: TiktokAdsAutoMode; skipRehearsal?: boolean } & TiktokAdsAutoConfig
) {
  return apiFetch<{ ok: true; mode: TiktokAdsAutoMode; config: TiktokAdsAutoConfig; status: TiktokAdsAutoStatus }>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/auto-rule`,
    { method: "PUT", body: JSON.stringify(body) }
  );
}

export interface TiktokAdsAutoPreviewVideo {
  videoId: string;
  spuId: string;
  cost: number;
  orders: number;
  gmv: number;
  roi: number | null;
  verdict: TiktokAdsAutoVerdict;
  reason: string;
}

export interface TiktokAdsAutoPreview {
  config: TiktokAdsAutoConfig;
  windowFrom: string;
  windowTo: string;
  summary: string;
  counts: Record<TiktokAdsAutoVerdict, number>;
  excludeSpend: number;
  excludeOrders: number;
  exclude: TiktokAdsAutoPreviewVideo[];
  heldByCap: TiktokAdsAutoPreviewVideo[];
  heldByFloor: TiktokAdsAutoPreviewVideo[];
  grace: TiktokAdsAutoPreviewVideo[];
  flag: TiktokAdsAutoPreviewVideo[];
  protected: TiktokAdsAutoPreviewVideo[];
  tracking: { seen: number; newVideos: number; graduated: number; relearning: number };
  /** "" = số liệu video của sàn ổn; có chữ = lượt chấm thật sẽ BỎ LƯỢT (báo cáo video đang thiếu so với tầng chiến dịch). */
  dataProblem: string;
  /** Mức loại ROI lượt chạy thử dùng. */
  hard: { hardRoi: number; basis: "pct" | "breakeven"; fallbackReason: string; label: string };
}

/** CHẠY THỬ cấu hình trên số thật (3+ call TikTok) — không ghi sổ, không loại. */
/**
 * LOẠI NGAY sau khi bật Tự loại thật: backend chấm lại và CHỈ gửi lệnh khi danh sách sẽ loại trùng khít `expectedVideoIds`
 * (danh sách khách vừa thấy). Lệch → 409 code "plan_changed".
 */
export function runTiktokAdsAutoRuleNow(campaignRowId: string, expectedVideoIds: string[]) {
  return apiFetch<{ outcome: "nothing" | "planned" | "executed" | "failed" | "skipped"; excluded: number; message: string; status: TiktokAdsAutoStatus | null }>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/auto-rule/run-now`,
    { method: "POST", body: JSON.stringify({ expectedVideoIds }) }
  );
}

export function previewTiktokAdsAutoRule(campaignRowId: string, config: TiktokAdsAutoConfig) {
  return apiFetch<TiktokAdsAutoPreview>(`/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/auto-rule/preview`, {
    method: "POST",
    body: JSON.stringify(config),
  });
}

export function copyTiktokAdsAutoRule(campaignRowId: string, targetIds: string[]) {
  return apiFetch<{ ok: true; copied: number; message: string }>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/auto-rule/copy`,
    { method: "POST", body: JSON.stringify({ targetIds }) }
  );
}

/** Video NGOÀI bảng soi, đếm theo trạng thái sàn (TikTok tự ngưng rải, chờ creator cấp quyền, không hoạt động…). */
export interface TiktokAdsOutsideVideos {
  from: string;
  to: string;
  groups: { status: string; videos: number; cost: number }[];
}

export function fetchTiktokAdsOutsideVideos(campaignRowId: string, range: { from: string; to: string }) {
  return apiFetch<TiktokAdsOutsideVideos>(
    `/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/videos/outside?from=${range.from}&to=${range.to}`
  );
}

export type TiktokAdsBacktestVerdict = "insufficient" | "right" | "recovered" | "middle";

export interface TiktokAdsBacktestVideo {
  videoId: string;
  spuId: string;
  /** Ngày ĐẦU TIÊN máy định loại (YYYY-MM-DD) — số bên dưới tính từ hôm sau ngày này. */
  firstPlannedOn: string;
  lastPlannedOn: string;
  plannedDays: number;
  /** Số liệu + căn cứ máy ghi ở lượt đầu tiên. */
  noteAtPlan: string;
  deliveryStatus: string;
  daysSince: number;
  cost: number;
  orders: number;
  gmv: number;
  roi: number | null;
  verdict: TiktokAdsBacktestVerdict;
}

/** ĐỐI CHIẾU DIỄN TẬP: video máy định loại, từ đó đến nay chạy ra sao (căn cứ để bật Tự loại thật). */
export interface TiktokAdsBacktest {
  firstPlanOn: string;
  videos: TiktokAdsBacktestVideo[];
  totals: { videos: number; cost: number; orders: number; gmv: number; roi: number | null };
  counts: Record<TiktokAdsBacktestVerdict, number>;
  /** Các mốc của chính khách dùng để kết luận. */
  marks: { roiTarget: number; hardRoi: number; hardBasis: "pct" | "breakeven"; minSpend: number };
  /** null = chưa có ngày nào để đối chiếu (máy mới định loại hôm nay / chưa định loại gì). */
  from: string | null;
  to: string;
  /** Diễn tập quá 30 ngày → TikTok chỉ cho số theo ngày của 30 ngày gần nhất. */
  truncated: boolean;
  planDays: number;
  /** Ngày khách đổi bộ số gần nhất — bảng CHỈ tính lượt diễn tập sau mốc này (lượt cũ chấm bằng bộ luật khác). null = chưa đổi. */
  configChangedOn: string | null;
  /** Số lượt diễn tập chạy bằng bộ số cũ, không đưa vào bảng. */
  plansBeforeChange: number;
}

export function fetchTiktokAdsBacktest(campaignRowId: string) {
  return apiFetch<TiktokAdsBacktest>(`/api/quang-cao/tiktok/campaigns/${encodeURIComponent(campaignRowId)}/auto-rule/backtest`);
}

/**
 * Lấy URL trang uỷ quyền Lazada. Callback đăng ký trên App Console là backend
 * RENDER (Lazada bắt https) nên khi chạy LOCAL, người dùng mở URL này ở tab
 * mới, uỷ quyền xong copy ?code=... từ URL callback rồi dán lại vào dialog.
 */
export function getLazadaAuthUrl(reconnectChannelId?: string) {
  const qs = reconnectChannelId
    ? `?channelId=${encodeURIComponent(reconnectChannelId)}`
    : "";
  return apiFetch<{ url: string }>(`/api/channels/lazada/auth-url${qs}`);
}

/**
 * Thông tin cho popup Kết nối Lazada. `subscribeUrl` khác null = backend cầm
 * app ISV: seller phải đăng ký gói Hubsell trên Lazada Service Marketplace
 * (bước 1, miễn phí) rồi mới ủy quyền được (bước 2). null = app in-house.
 */
export interface LazadaConnectInfo {
  configured: boolean;
  subscribeUrl: string | null;
}

export function fetchLazadaConnectInfo() {
  return apiFetch<LazadaConnectInfo>("/api/channels/lazada/connect-info");
}

/** Gian Lazada vừa kết nối (không chứa token). */
export interface LazadaConnectedChannel {
  id: string;
  channelName: ChannelName;
  shopName: string;
  externalShopId: string | null;
  status: string;
  /** true = gian vừa tạo; false = gian đã có. Thiếu = backend bản cũ. */
  isNew?: boolean;
}

/**
 * Đổi CODE uỷ quyền Lazada (dán tay từ URL callback) lấy token + lưu gian hàng.
 * Danh tính chủ shop lấy từ JWT đăng nhập nên không cần state ở luồng này.
 */
export function connectLazadaCode(code: string, reconnectChannelId?: string) {
  return apiFetch<{ message: string; channel: LazadaConnectedChannel }>(
    "/api/channels/lazada/connect",
    { method: "POST", body: JSON.stringify({ code, channelId: reconnectChannelId }) }
  );
}

/** Kết quả một gian TikTok đã nối qua OAuth (không chứa token). */
export interface TiktokConnectedChannel {
  id: string;
  channelName: ChannelName;
  shopName: string;
  externalShopId: string | null;
  status: string;
}

/**
 * Gửi auth_code (TikTok trả về ở callback) lên backend để đổi lấy access token,
 * lấy shop_cipher và lưu gian hàng. state đã được FE đối chiếu trước khi gọi.
 */
export function tiktokCallback(code: string, reconnectChannelId?: string) {
  return apiFetch<{ message?: string; connected: number; channels: TiktokConnectedChannel[] }>(
    "/api/channels/tiktok/callback",
    { method: "POST", body: JSON.stringify({ code, channelId: reconnectChannelId }) }
  );
}

/** Kết quả đồng bộ đơn hàng thật (TikTok/Shopee) về DB. */
export interface SyncOrdersResult {
  message: string;
  fetched: number;
  created: number;
  updated: number;
  itemsCreated: number;
  pages: number;
}

/**
 * Nút "Đồng bộ đơn" khi gian đi nhánh nạp theo mốc (lát 3.10c): máy chủ chỉ NHẬN
 * yêu cầu rồi trả ngay, worker tải đơn ở nền — không có số đơn để báo.
 */
export interface SyncOrdersQueued {
  queued: true;
  /** true = bắt đầu tải lại từ đầu; false = gian đang tải dở, tải tiếp. */
  restarted: boolean;
  message: string;
  history: ChannelHistoryProgress;
}

/**
 * Kéo đơn hàng thật về hệ thống (upsert theo mã đơn). Endpoint tự dispatch theo
 * sàn của gian (TikTok/Shopee) — dùng chung cho mọi gian đã nối API thật.
 */
export function syncChannelOrders(channelId: string) {
  return apiFetch<SyncOrdersResult | SyncOrdersQueued>(`/api/channels/${channelId}/sync-orders`, {
    method: "POST",
  });
}

/** Kết quả đồng bộ đối soát/dòng tiền TikTok thật. */
export interface SyncSettlementsResult {
  message: string;
  statements: number;
  transactions: number;
  ordersUpdated: number;
  /** Shopee / TikTok: đơn sàn trả đúng số đang lưu → không ghi lại. */
  ordersUnchanged?: number;
  ordersNotFound: number;
  pages: number;
  /** TikTok: dòng cấp shop không gắn đơn + số cửa sổ thời gian đã quét. */
  unlinked?: number;
  windows?: number;
  /** TikTok/Shopee: kết quả lượt ước tính cho đơn chờ đối soát (null nếu lỗi). */
  estimates?: {
    transactions?: number;
    ordersUpdated: number;
    ordersNotFound?: number;
    skippedSettled?: number;
    pages?: number;
  } | null;
  estimatesError?: string | null;
}

/** Kéo đối soát thật từ TikTok Shop → cập nhật số quyết toán từng đơn (Cash Flow). */
export function syncTiktokSettlements(channelId: string) {
  return apiFetch<SyncSettlementsResult>(
    `/api/channels/${channelId}/sync-settlements`,
    { method: "POST" }
  );
}

/** Sửa tên gian hàng và/hoặc % phí sàn. feeRate ở dạng thập phân (0.12 = 12%). */
export function updateChannel(
  id: string,
  data: { shopName?: string; feeRate?: number }
) {
  return apiFetch<Channel>(`/api/channels/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function disconnectChannel(id: string) {
  return apiFetch<Channel>(`/api/channels/${id}/disconnect`, { method: "POST" });
}

/** Xóa hẳn gian ĐÃ NGẮT kết nối (cascade đơn, SP sàn, đối soát… của gian đó). */
/**
 * Xóa hẳn gian đã ngắt. `pending: true` = gian nhiều đơn, máy chủ đang xóa nốt ở
 * nền: gian còn nằm trong danh sách (đã ngắt) tới khi xong.
 */
export function deleteChannel(id: string) {
  return apiFetch<{
    ok: true;
    pending?: boolean;
    deleted: { id: string; shopName: string; orders: number; channelProducts: number };
  }>(`/api/channels/${id}`, { method: "DELETE" });
}

/** Danh sách sản phẩm sàn ở tầng đệm, kèm trạng thái liên kết. */
export function fetchChannelProducts(params: {
  /** Lọc theo SÀN (Shopee/Lazada/…). Kết hợp được với channelId. */
  channelName?: ChannelName;
  channelId?: string;
  linked?: "yes" | "no";
  search?: string;
  page?: number;
  pageSize?: number;
  /** "grouped" = phân trang theo SẢN PHẨM SÀN (tab cha–con); mặc định phẳng theo dòng. */
  view?: "grouped";
  /** Trạng thái TRÊN SÀN: đang bán / sàn đã gỡ (dòng DELISTED giữ lại để không mất liên kết). */
  status?: "active" | "delisted";
  /** Nhóm theo SẢN PHẨM (chỉ với view=grouped): bỏ qua linked/status, trả mọi phân loại của sản phẩm. */
  bucket?: ChannelProductBucket;
}) {
  const qs = new URLSearchParams();
  if (params.bucket) qs.set("bucket", params.bucket);
  if (params.channelName) qs.set("channelName", params.channelName);
  if (params.channelId) qs.set("channelId", params.channelId);
  if (params.linked) qs.set("linked", params.linked);
  if (params.view) qs.set("view", params.view);
  if (params.status) qs.set("status", params.status);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  return apiFetch<ChannelProductListResponse>(`/api/mappings?${qs.toString()}`);
}

/** Gỡ liên kết — sản phẩm sàn vẫn còn ở tầng đệm, chỉ bỏ nối về kho gốc. */
export function unlinkChannelProducts(channelProductIds: string[]) {
  return apiFetch<{ unlinked: number }>("/api/mappings/unlink", {
    method: "POST",
    body: JSON.stringify({ channelProductIds }),
  });
}

// 05/12/2026 anh Trung BỎ tự khớp không xem lại + tạo SKU kho hàng loạt từ sàn (autoMatchMappings,
// createProductsFromMappings, quickLinkChannel, fetchFallbackSkuItems): sinh sản phẩm kho trùng khi khách nối
// nhiều gian — docs QUAN-LY-KHO-TAI-CAU-TRUC mục 16. Nối theo mã trùng nay chỉ còn đường CÓ XEM LẠI bên dưới
// (previewAutoMatch → linkMappingPairs). ĐỪNG thêm lại.

// ----- Thiết kế lại Sản phẩm trên sàn (05/11/2026): bỏ qua · nối theo cặp · xem trước tự khớp · tra theo đơn · lịch sử -----

export function ignoreChannelProducts(channelProductIds: string[], ignored: boolean) {
  return apiFetch<{ updated: number; ignored: boolean }>("/api/mappings/ignore", {
    method: "POST",
    body: JSON.stringify({ channelProductIds, ignored }),
  });
}

export interface MappingPair {
  channelProductId: string;
  productId: string;
}

/** Nối theo cặp phân loại sàn → SKU kho (ngăn kéo nối, tự khớp đã duyệt, nối trên đơn). ≤ 500 cặp. */
export function linkMappingPairs(pairs: MappingPair[], source: "manual" | "auto" | "order" = "manual") {
  return apiFetch<{ linked: number; products: number; seededProducts: number; deactivated: { id: string; skuCode: string }[] }>(
    "/api/mappings/link-batch",
    { method: "POST", body: JSON.stringify({ pairs, source }) }
  );
}

export interface AutoMatchCandidate {
  channelProductId: string;
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  channelSku: string;
  /** Mã người bán đã dùng để khớp (khóa `channelSku` đã bỏ đuôi "(phân loại) #id"). Máy chủ cũ không trả. */
  sellerSku?: string;
  productName: string;
  variantName: string | null;
  channelStock: number | null;
  productId: string;
  productSku: string;
  productTitle: string;
  productVariant: string | null;
  /** Vì sao phải rà tay (nhóm review). */
  reason: string | null;
}

/** Xem trước tự khớp theo mã: sure (áp được) · review (cần rà) · none (không khớp, chỉ đếm). */
export function previewAutoMatch(channelId?: string) {
  const qs = channelId ? `?channelId=${encodeURIComponent(channelId)}` : "";
  return apiFetch<{ sure: AutoMatchCandidate[]; review: AutoMatchCandidate[]; none: number; scanned: number }>(
    `/api/mappings/auto-match/preview${qs}`
  );
}

/** Mọi phân loại của SẢN PHẨM sàn chứa (gian, mã sàn) — mở ngăn kéo nối từ một dòng đơn. */
export function lookupChannelProductGroup(channelId: string, sku: string) {
  const qs = new URLSearchParams({ channelId, sku });
  return apiFetch<{ items: ChannelProduct[] }>(`/api/mappings/lookup?${qs.toString()}`);
}

export interface MappingLogEntry {
  id: string;
  action: "LINK" | "UNLINK" | "CREATE" | "IGNORE" | "UNIGNORE";
  source: string;
  channelSku: string | null;
  productSku: string | null;
  shopName: string | null;
  channelName: ChannelName | null;
  actorName: string | null;
  createdAt: string;
}

export function fetchMappingLogs(params: { page?: number; pageSize?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  return apiFetch<{ items: MappingLogEntry[]; total: number; page: number; pageSize: number; pageCount: number }>(
    `/api/mappings/logs?${qs.toString()}`
  );
}

// Giả lập một đơn hàng từ sàn gửi về (gọi webhook công khai)
export function sendMockOrder(data: {
  channelId: string;
  webhookToken: string;
  customerName?: string;
  items: { channelSku: string; quantity: number }[];
}) {
  return apiFetch<{
    message: string;
    order: { orderCode: string; totalAmount: string | number };
    adjustments: { productName: string; deducted: number; newQuantity: number }[];
  }>("/api/webhooks/mock-order", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ----- Kho hàng -----

export function adjustInventory(data: {
  productId: string;
  type: "IMPORT" | "EXPORT";
  quantity: number;
  /** Ghi chú tự do. */
  reason?: string;
  /** Lý do theo danh sách (lib/stock-reason.ts) — không bắt buộc. */
  reasonCode?: string;
  /** Vị trí chứa hàng (đợt B) — bỏ trống = gốc (nhập) / theo ưu tiên (xuất). */
  locationId?: string;
}) {
  return apiFetch<{ product: Product; log: InventoryLog }>(
    "/api/inventory/adjust",
    { method: "POST", body: JSON.stringify(data) }
  );
}

/**
 * SỬA TỒN TRỰC TIẾP trên bảng: gửi số MỚI, server tự tính chênh lệch với tồn
 * hiện tại (khoá dòng), ghi log nhập/xuất rồi đẩy Có thể bán lên các gian đã nối.
 */
export function setInventoryQuantity(productId: string, quantity: number, opts: { force?: boolean } = {}) {
  // Shop ON_HAND: `quantity` là số hàng TRONG KHO. Gõ thấp hơn phần đang giữ cho đơn → máy chủ trả 409
  // mã BELOW_HELD (cảnh báo, không khóa cứng); gửi lại kèm `force` thì lưu.
  return apiFetch<{ product: Product; log: InventoryLog | null; delta: number; stockModel?: StockModel }>(
    "/api/inventory/set",
    { method: "POST", body: JSON.stringify({ productId, quantity, ...(opts.force ? { force: true } : {}) }) }
  );
}

/** PHIẾU NHẬP / XUẤT NHIỀU MÃ (24/09): cộng thêm / trừ bớt, một transaction, ≤ 200 mã. */
export function adjustInventoryBulk(data: {
  type: "IMPORT" | "EXPORT";
  /** purchasePrice (đ) chỉ có nghĩa với phiếu NHẬP và người thấy tài chính (05/11/2026). */
  items: { productId: string; quantity: number; purchasePrice?: number }[];
  reason?: string;
  /** Lý do theo danh sách (lib/stock-reason.ts), một lý do cho cả phiếu — không bắt buộc. */
  reasonCode?: string;
  locationId?: string;
  /** Nhà cung cấp của phiếu NHẬP: chọn nhà đã có (id) hoặc gõ tên mới (tạo tại chỗ). */
  supplierId?: string;
  supplierName?: string;
  /**
   * Thanh toán nhà cung cấp lúc lập phiếu NHẬP (08/11/2026, mục 8 — công nợ bản hẹp): trả đủ / chưa trả /
   * trả một phần. Không gửi = không theo dõi công nợ cho phiếu này.
   */
  payment?: { mode: "full" | "none" } | { mode: "partial"; amount: number };
}) {
  return apiFetch<{
    type: "IMPORT" | "EXPORT";
    count: number;
    totalQuantity: number;
    products: { productId: string; skuCode: string; quantityInStock: number }[];
    /** Phiếu kho vừa lập (05/11/2026) — in ngay / in lại ở tab Phiếu kho. */
    voucher: { id: string; code: string };
    supplier: { id: string; name: string } | null;
  }>("/api/inventory/adjust-bulk", { method: "POST", body: JSON.stringify(data) });
}

// ----- PHIẾU NHẬP / XUẤT KHO (05/11/2026, docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 4) -----

export type StockVoucherType = "IMPORT" | "EXPORT";
/** STOCK = phiếu nhập / xuất kho; OPENING_DEBT = khoản nợ đầu kỳ nhà cung cấp, không có dòng hàng (06/12/2026, công nợ mục 43). */
export type StockVoucherKind = "STOCK" | "OPENING_DEBT";

export interface StockVoucherSummary {
  id: string;
  code: string;
  type: StockVoucherType;
  kind: StockVoucherKind;
  reason: string;
  locationName: string | null;
  lineCount: number;
  totalQuantity: number;
  /** null = tài khoản không được xem tài chính. */
  totalCost: number | null;
  createdAt: string;
  createdByName: string | null;
  /** Nhà cung cấp của phiếu nhập (05/11/2026) — tên chụp lúc lập. */
  supplierId: string | null;
  supplierName: string | null;
  /** Công nợ NCC (08/11/2026, mục 8): đã trả / còn nợ; null = không theo dõi hoặc tài khoản không thấy tài chính. */
  paidAmount: number | null;
  debt: number | null;
}

/** Một lần trả tiền nhà cung cấp cho một phiếu nhập (08/11/2026, mục 8). */
export interface SupplierPaymentRow {
  id: string;
  amount: number;
  paidAt: string;
  note: string | null;
  createdByName: string | null;
}

export interface StockVoucherLine {
  productId: string;
  skuCode: string;
  productName: string;
  variantName: string | null;
  quantity: number;
  unitCost: number | null;
  balanceAfter: number;
  /** Giá nhập của dòng (đ) — chỉ phiếu nhập; null = chưa ghi hoặc tài khoản không thấy tài chính. */
  purchasePrice?: number | null;
}

export interface StockVoucherDetail {
  voucher: Omit<StockVoucherSummary, "createdByName"> & { lines: StockVoucherLine[] };
  /** Lịch sử trả tiền NCC, mới nhất trước — rỗng khi không theo dõi / không thấy tài chính. */
  payments: SupplierPaymentRow[];
  supplier: { name: string; phone: string | null; taxCode: string | null; address: string | null } | null;
  shop: { name: string; phone: string | null; email: string | null };
  createdByName: string | null;
}

/** Sửa nhà cung cấp / giá nhập trên phiếu NHẬP đã lập (không sửa số lượng). supplierId: null = bỏ nhà cung cấp. */
export function updateStockVoucher(
  id: string,
  data: { supplierId?: string | null; supplierName?: string; prices?: { productId: string; purchasePrice: number | null }[] }
) {
  return apiFetch<{ ok: true; supplier: { id: string; name: string } | null; priceCount: number }>(
    `/api/inventory/vouchers/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(data) }
  );
}

// ----- CÔNG NỢ NHÀ CUNG CẤP — bản hẹp (08/11/2026, docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 8) -----

export interface VoucherPayable {
  totalCost: number;
  paidAmount: number | null;
  debt: number | null;
}

/** Bắt đầu theo dõi công nợ cho phiếu nhập chưa theo dõi: "chưa trả" = ghi nợ toàn bộ. */
export function markVoucherUnpaid(voucherId: string) {
  return apiFetch<{ ok: true } & VoucherPayable>(`/api/inventory/vouchers/${encodeURIComponent(voucherId)}/payable`, { method: "POST" });
}

/** Ghi MỘT lần trả tiền nhà cung cấp cho phiếu nhập. paidAt = ISO; không gửi = bây giờ. */
export function recordSupplierPayment(voucherId: string, data: { amount: number; paidAt?: string; note?: string }) {
  return apiFetch<{ ok: true; paymentId: string } & VoucherPayable>(`/api/inventory/vouchers/${encodeURIComponent(voucherId)}/payments`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function deleteSupplierPayment(voucherId: string, paymentId: string) {
  return apiFetch<{ ok: true } & VoucherPayable>(
    `/api/inventory/vouchers/${encodeURIComponent(voucherId)}/payments/${encodeURIComponent(paymentId)}`,
    { method: "DELETE" }
  );
}

// ----- NỢ ĐẦU KỲ NHÀ CUNG CẤP (06/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 43) -----

/**
 * Ghi một khoản nợ nhà cung cấp có từ TRƯỚC khi dùng Hubsell. `date` = yyyy-MM-dd (không gửi = hôm nay).
 * `clientRef` = khóa chống bấm đúp sinh một lần cho mỗi lần mở hộp: gửi lại cùng khóa → `replayed`, không ghi thêm.
 */
export function recordSupplierOpeningDebt(data: {
  supplierId?: string;
  supplierName?: string;
  amount: number;
  date?: string;
  note?: string;
  clientRef: string;
}) {
  return apiFetch<{
    ok: true;
    replayed: boolean;
    voucher: { id: string; code: string };
    supplier: SupplierBrief;
    amount: number;
    /** Tổng còn nợ nhà cung cấp này sau khi ghi. */
    supplierDebt: number;
  }>("/api/inventory/suppliers/opening-debt", { method: "POST", body: JSON.stringify(data) });
}

/** Xóa một khoản nợ đầu kỳ ghi nhầm — chỉ được khi chưa có lần trả nào. */
export function deleteSupplierOpeningDebt(voucherId: string) {
  return apiFetch<{ ok: true }>(`/api/inventory/vouchers/${encodeURIComponent(voucherId)}/opening-debt`, { method: "DELETE" });
}

// ----- NHÀ CUNG CẤP + BÁO CÁO NHẬP HÀNG (05/11/2026, docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 5) -----

export interface SupplierBrief {
  id: string;
  name: string;
}

export interface SupplierRow extends SupplierBrief {
  phone: string | null;
  taxCode: string | null;
  address: string | null;
  note: string | null;
  isActive: boolean;
  voucherCount: number;
  totalQuantity: number;
  /** Σ số lượng × giá nhập trên các dòng CÓ giá; null = chưa dòng nào có giá / không thấy tài chính. */
  totalValue: number | null;
  lastImportAt: string | null;
  /** Còn nợ HIỆN TẠI trên mọi phiếu nhập đang theo dõi (không theo khoảng ngày); null = không thấy tài chính. */
  debt: number | null;
  debtVoucherCount: number | null;
}

export interface SupplierListResponse {
  items: SupplierRow[];
  unassigned: { voucherCount: number; totalQuantity: number };
  costHidden: boolean;
  /** Σ còn nợ mọi nhà cung cấp; null = không thấy tài chính. */
  totalDebt: number | null;
}

export function fetchSupplierOptions() {
  return apiFetch<{ items: SupplierBrief[] }>("/api/inventory/suppliers?brief=1");
}

export function fetchSuppliers(params: { search?: string; from?: string; to?: string }) {
  const qs = new URLSearchParams({ includeInactive: "1" });
  if (params.search) qs.set("search", params.search);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  return apiFetch<SupplierListResponse>(`/api/inventory/suppliers?${qs.toString()}`);
}

export interface SupplierInput {
  name: string;
  phone?: string | null;
  taxCode?: string | null;
  address?: string | null;
  note?: string | null;
  isActive?: boolean;
}

export function createSupplier(data: SupplierInput) {
  return apiFetch<{ supplier: SupplierBrief }>("/api/inventory/suppliers", { method: "POST", body: JSON.stringify(data) });
}

export function updateSupplier(id: string, data: Partial<SupplierInput>) {
  return apiFetch<{ supplier: SupplierBrief }>(`/api/inventory/suppliers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export interface PurchaseStatSupplier {
  /** null = phiếu nhập không ghi nhà cung cấp. */
  supplierId: string | null;
  supplierName: string | null;
  quantity: number;
  voucherCount: number;
  avgPrice: number | null;
  lastPrice: number | null;
  lastPriceAt: string | null;
  lastImportAt: string;
}

export interface PurchaseStatProduct {
  productId: string;
  skuCode: string;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  /** Giá vốn đang dùng của SKU (cấu hình Giá vốn). */
  costPrice: number | null;
  totalQuantity: number;
  /** Số lượng nằm trên các dòng CÓ giá nhập — mẫu số của giá trung bình. */
  pricedQuantity: number;
  voucherCount: number;
  /** Bình quân theo số lượng; null = chưa dòng nào có giá. */
  avgPrice: number | null;
  lastImportAt: string;
  suppliers: PurchaseStatSupplier[];
}

export type PurchaseStatSort = "recent" | "quantity" | "avg";

export function fetchPurchaseStatsByProduct(params: {
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
  sort?: PurchaseStatSort;
  dir?: "asc" | "desc";
}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params.sort) qs.set("sort", params.sort);
  if (params.dir) qs.set("dir", params.dir);
  return apiFetch<{ items: PurchaseStatProduct[]; total: number; page: number; pageSize: number; pageCount: number }>(
    `/api/inventory/purchase-stats/products?${qs.toString()}`
  );
}

export function fetchStockVouchers(params: {
  type?: StockVoucherType;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
  supplierId?: string;
  /** Chỉ phiếu nhập còn nợ nhà cung cấp (08/11/2026, mục 8). */
  debt?: boolean;
}) {
  const qs = new URLSearchParams();
  if (params.type) qs.set("type", params.type);
  if (params.supplierId) qs.set("supplierId", params.supplierId);
  if (params.debt) qs.set("debt", "1");
  if (params.q) qs.set("q", params.q);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  return apiFetch<{
    items: StockVoucherSummary[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    /** Số phiếu còn nợ + tổng nợ (theo nhà cung cấp đang lọc); null = không thấy tài chính. */
    debtSummary: { voucherCount: number; total: number } | null;
  }>(`/api/inventory/vouchers?${qs.toString()}`);
}

export function fetchStockVoucher(id: string) {
  return apiFetch<StockVoucherDetail>(`/api/inventory/vouchers/${encodeURIComponent(id)}`);
}

/** Mở bản in phiếu kho (A4, in trong trình duyệt) ở tab mới. */
export function stockVoucherPrintUrl(id: string): string {
  return `/print/stock-voucher/${encodeURIComponent(id)}`;
}

/** Một nhóm lý do của báo cáo "Hàng hỏng, mất & chênh kiểm kê" (kho chuẩn quốc tế lát 4, 20/11/2026). */
export interface LossReportGroup {
  key: string;
  label: string;
  /** Tổng số lượng GIẢM (số dương) và TĂNG của nhóm trong kỳ — không bù trừ nhau. */
  down: number;
  up: number;
  skus: number;
  lines: number;
  /** Theo giá vốn hiện tại — chỉ có khi người xem thấy tài chính. */
  downValue?: number;
  upValue?: number;
}

export interface LossReport {
  from: string;
  to: string;
  groups: LossReportGroup[];
  total: { down: number; up: number; downValue?: number; upValue?: number };
  /** 20 mã giảm ròng nhiều nhất trong kỳ. */
  top: {
    productId: string;
    skuCode: string;
    productName: string;
    variantName: string | null;
    down: number;
    up: number;
    netValue?: number;
  }[];
  costPriceHidden: boolean;
}

export function fetchLossReport(params: { from: string; to: string }) {
  const qs = new URLSearchParams({ from: params.from, to: params.to });
  return apiFetch<LossReport>(`/api/inventory/loss-report?${qs.toString()}`);
}

/** NHẬT KÝ KHO — sổ toàn shop hoặc theo một SKU, có lọc + phân trang (24/09). */
export function fetchInventoryLogs(params: {
  productId?: string;
  from?: string;
  to?: string;
  type?: InventoryLogType;
  q?: string;
  page?: number;
  pageSize?: number;
}) {
  const qs = new URLSearchParams();
  if (params.productId) qs.set("productId", params.productId);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.type) qs.set("type", params.type);
  if (params.q) qs.set("q", params.q);
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  return apiFetch<InventoryLogListResponse>(`/api/inventory/logs?${qs.toString()}`);
}

// ----- VỊ TRÍ CHỨA HÀNG (đợt B 24/09) — kho nhỏ / kệ / ô, cây cha-con -----

export interface StockLocation {
  id: string;
  parentId: string | null;
  name: string;
  code: string | null;
  /** Thứ tự ưu tiên trừ hàng (nhỏ = lấy trước). */
  sortOrder: number;
  /** Vị trí gốc — nhận hàng khi không chỉ định; mỗi shop đúng một. */
  isDefault: boolean;
  /** Nơi nhận hàng hoàn mặc định; không có thì hoàn về đúng vị trí đã trừ. */
  isReturnDefault: boolean;
  sellable: boolean;
  createdAt: string;
  /** Đường dẫn cây "Kho 2 › Kệ A1 › T2" (backend tính; vắng = tên). */
  path?: string;
  /** Số SKU đang có hàng (≠ 0) tại vị trí. */
  skuCount: number;
  totalQuantity: number;
}

export interface StockLocationListResponse {
  items: StockLocation[];
  /** false = shop chưa tạo vị trí nào (giao diện y hệt cũ). */
  enabled: boolean;
}

export function fetchStockLocations() {
  return apiFetch<StockLocationListResponse>("/api/stock-locations");
}

/** Thêm vị trí — lần đầu backend tự sinh gốc "Kho chính" và đổ tồn hiện có vào. */
export function createStockLocation(data: { name: string; code?: string; parentId?: string | null }) {
  return apiFetch<
    StockLocationListResponse & {
      created: { id: string; name: string };
      createdRoot: { id: string; name: string } | null;
    }
  >("/api/stock-locations", { method: "POST", body: JSON.stringify(data) });
}

export function updateStockLocation(
  id: string,
  data: {
    name?: string;
    code?: string | null;
    parentId?: string | null;
    isDefault?: true;
    isReturnDefault?: boolean;
    sellable?: boolean;
  }
) {
  return apiFetch<StockLocationListResponse>(`/api/stock-locations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function reorderStockLocations(ids: string[]) {
  return apiFetch<StockLocationListResponse>("/api/stock-locations/order", {
    method: "PUT",
    body: JSON.stringify({ ids }),
  });
}

export function deleteStockLocation(id: string) {
  return apiFetch<StockLocationListResponse>(`/api/stock-locations/${id}`, { method: "DELETE" });
}

export interface ProductStockLevelRow {
  id: string;
  name: string;
  code: string | null;
  isDefault: boolean;
  sellable: boolean;
  quantity: number;
}

/** Tồn theo từng vị trí của MỘT SKU (đủ mọi vị trí, không có dòng = 0). */
export function fetchProductStockLevels(productId: string) {
  return apiFetch<{
    product: { id: string; skuCode: string; productName: string; quantityInStock: number };
    levels: ProductStockLevelRow[];
  }>(`/api/stock-locations/levels?productId=${encodeURIComponent(productId)}`);
}

/** Chuyển hàng giữa hai vị trí — tổng không đổi, không đẩy sàn. */
export function transferStock(data: {
  fromLocationId: string;
  toLocationId: string;
  items: { productId: string; quantity: number }[];
  reason?: string;
}) {
  return apiFetch<{ moved: number; results: { productId: string; from: number; to: number }[] }>(
    "/api/stock-locations/transfer",
    { method: "POST", body: JSON.stringify(data) }
  );
}

/** Sinh vị trí hàng loạt theo mẫu "Kệ A[1-5]" / "Kệ [A-C][1-3]" (≤ 200, tên trùng bỏ qua). */
export function bulkCreateStockLocations(data: { pattern: string; parentId?: string | null }) {
  // parentId = kho/kệ cha — kệ sinh ra nằm TRONG kho đó, không thành kho khác.
  return apiFetch<
    StockLocationListResponse & {
      created: number;
      skipped: string[];
      createdRoot: { id: string; name: string } | null;
    }
  >("/api/stock-locations/bulk", { method: "POST", body: JSON.stringify(data) });
}

/** Tem vị trí (PDF A4, mã vạch theo mã) — bỏ trống ids = in hết. */
export async function fetchStockLocationLabelsPdf(ids?: string[]): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`${API_URL}/api/stock-locations/labels`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ ids: ids ?? [] }),
  });
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.blob();
}

// ----- KIỂM KÊ (đợt 2) -----

export interface StocktakeRow {
  productId: string;
  skuCode: string;
  /** Mã vạch quản lý — để ô quét của phiếu kiểm kê khớp ngay trên máy. */
  barcode?: string | null;
  productName: string;
  isActive: boolean;
  /**
   * Số sổ. Shop LEGACY: tồn bán (tại vị trí, hoặc toàn kho). Shop ON_HAND: hàng TRONG KHO — gồm cả
   * kiện đã gói cho đơn chưa giao.
   */
  book: number;
  /** ON_HAND: trong số sổ có bao nhiêu đang giữ cho đơn đã chốt (kiện đã gói chưa giao). */
  held?: number;
}

// ----- KIỂM KÊ THEO PHIÊN (kho chuẩn quốc tế lát 5, 20/11/2026 — backend routes/stocktakes.ts) -----

export type StocktakeSessionStatus = "COUNTING" | "PENDING" | "APPROVED" | "CANCELLED";

export interface StocktakeSessionSummary {
  id: string;
  code: string;
  status: StocktakeSessionStatus;
  locationName: string | null;
  blind: boolean;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  lineCount: number;
  adjustedCount: number;
  totalDown: number;
  totalUp: number;
}

export interface StocktakeSessionLine {
  productId: string;
  skuCode: string;
  productName: string;
  counted: number;
  countedAt: string;
  countedByName: string | null;
  /** Các trường dưới KHÔNG có khi phiên đếm mù và người xem không phải chủ shop (đang đếm). */
  bookAtCount?: number;
  /** Phiên còn mở: số sổ đã đổi bao nhiêu từ lúc đếm; null = mã đã bị xóa khỏi kho. */
  drift?: number | null;
  bookAtApply?: number | null;
  /** Phần chênh đã ghi vào kho lúc duyệt; null sau khi duyệt = mã đã xóa, không áp. */
  delta?: number | null;
  applied?: boolean;
}

export interface StocktakeSessionDetail {
  session: {
    id: string;
    code: string;
    status: StocktakeSessionStatus;
    stockModel: StockModel;
    locationId: string | null;
    locationName: string | null;
    blind: boolean;
    note: string | null;
    createdAt: string;
    createdByName: string | null;
    submittedAt: string | null;
    submittedByName: string | null;
    approvedAt: string | null;
    approvedByName: string | null;
    cancelledAt: string | null;
    adjustedCount: number;
    totalDown: number;
    totalUp: number;
  };
  lines: StocktakeSessionLine[];
  /** Đếm mù đang che số sổ với người xem này. */
  hideBook: boolean;
  /** Người xem là chủ shop → được duyệt. */
  canApprove: boolean;
  shop: { name: string; phone: string | null; email: string | null };
}

export function fetchStocktakeSessions() {
  return apiFetch<{ items: StocktakeSessionSummary[]; canApprove: boolean }>("/api/stocktakes");
}

export function createStocktakeSession(data: { locationId?: string; blind?: boolean; note?: string }) {
  return apiFetch<{ id: string; code: string }>("/api/stocktakes", { method: "POST", body: JSON.stringify(data) });
}

export function fetchStocktakeSession(id: string) {
  return apiFetch<StocktakeSessionDetail>(`/api/stocktakes/${encodeURIComponent(id)}`);
}

/** Ghi số đếm: `counted` đặt số, `add` cộng dồn (máy quét), `counted: null` bỏ dòng. */
export function countStocktakeSession(
  id: string,
  items: ({ productId: string; counted: number | null } | { productId: string; add: number })[]
) {
  return apiFetch<{ lines: { productId: string; counted: number; bookAtCount?: number }[]; cleared: string[] }>(
    `/api/stocktakes/${encodeURIComponent(id)}/count`,
    { method: "POST", body: JSON.stringify({ items }) }
  );
}

export function moveStocktakeSession(id: string, action: "submit" | "reopen" | "cancel") {
  return apiFetch<{ status: StocktakeSessionStatus }>(`/api/stocktakes/${encodeURIComponent(id)}/${action}`, { method: "POST" });
}

export function approveStocktakeSession(id: string) {
  return apiFetch<{ status: "APPROVED"; lineCount: number; adjustedCount: number; totalDown: number; totalUp: number }>(
    `/api/stocktakes/${encodeURIComponent(id)}/approve`,
    { method: "POST" }
  );
}

/** Danh sách mã cần đếm: theo vị trí = chỉ ô có hàng; toàn kho = mọi SKU đang bán. */
export function fetchStocktakeSheet(locationId?: string) {
  const qs = locationId ? `?locationId=${encodeURIComponent(locationId)}` : "";
  return apiFetch<{
    location: { id: string; name: string } | null;
    rows: StocktakeRow[];
    truncated: boolean;
    stockModel?: StockModel;
  }>(`/api/inventory/stocktake/sheet${qs}`);
}

/** Số sổ hiện tại của một nhóm mã (dòng thêm bằng quét, khi tải lại trang kiểm kê). Mã đã xóa không trả về. */
export function fetchStocktakeRows(locationId: string | undefined, productIds: string[]) {
  return apiFetch<{ rows: StocktakeRow[]; stockModel?: StockModel }>("/api/inventory/stocktake/rows", {
    method: "POST",
    body: JSON.stringify({ locationId, productIds }),
  });
}

/** Chốt kiểm kê: mỗi mã lệch một dòng ADJUST "Kiểm kê …: sổ a → đếm b". */
export function submitStocktake(data: {
  locationId?: string;
  /** `book` = số sổ LÚC ĐẾM. Shop ON_HAND ghi phần chênh so với số này; shop LEGACY bỏ qua. */
  items: { productId: string; counted: number; book?: number }[];
  note?: string;
}) {
  return apiFetch<{
    counted: number;
    adjusted: number;
    unchanged: number;
    /** `drift` (ON_HAND): số sổ đã đổi bao nhiêu từ lúc đếm tới lúc chốt. */
    lines: { productId: string; skuCode: string; before: number; after: number; delta: number; drift?: number }[];
    stockModel?: StockModel;
  }>("/api/inventory/stocktake", { method: "POST", body: JSON.stringify(data) });
}

/** CẤT HÀNG LÊN KỆ: nhiều dòng, mỗi dòng nơi đi/đến riêng, một transaction. */
export function putawayStock(data: {
  lines: { productId: string; fromLocationId: string; toLocationId: string; quantity: number }[];
  reason?: string;
}) {
  return apiFetch<{
    moved: number;
    totalQuantity: number;
    results: { productId: string; toLocationId: string; from: number; to: number; totalChanged: boolean }[];
  }>("/api/stock-locations/putaway", { method: "POST", body: JSON.stringify(data) });
}

/** Sửa số tại một vị trí (thay kiểm kê ở đợt 1) — tổng đổi theo, đẩy sàn. */
export function setStockLevel(data: {
  productId: string;
  locationId: string;
  quantity: number;
  reason?: string;
}) {
  return apiFetch<{
    productId: string;
    locationId: string;
    previous: number;
    quantity: number;
    delta: number;
    quantityInStock: number;
  }>("/api/stock-locations/set-level", { method: "POST", body: JSON.stringify(data) });
}

// ----- Trung tâm điều hành (Command Center) -----
//
// Chỉ lưu các THAY ĐỔI do người dùng tạo (đã xử lý / chat / nhật ký). Cảnh báo
// gốc vẫn sinh ở frontend. role/tag để dạng string vì đây là vai trò & nhóm
// riêng của Command Center (types.ts), component tự ép về kiểu của nó.

/** Một dòng nhật ký vận hành đã lưu. */
export interface OpsActivityDTO {
  id: string;
  tag: string;
  message: string;
  /** {refs, refTotal, href, label} — mã đơn liên quan (null với dòng cũ). */
  meta?: unknown;
  at: string;
}

/** Một tin thảo luận đã lưu (body là ChatBody dạng JSON). */
export interface OpsChatDTO {
  id: string;
  alertId: string;
  author: string;
  role: string;
  body: unknown;
  at: string;
}

/** Một cảnh báo THẬT từ bảng OpsAlert (detector backend quét dữ liệu thật). */
export interface OpsAlertDTO {
  id: string;
  /** Loại detector: stockout | channel-disconnected | loss-orders | shipping-fee-diff */
  type: string;
  tag: string;
  severity: string;
  title: string;
  summary: string;
  /** ActionParams cho nút xử lý (VD {kind:"navigate",href,label}) — có thể null. */
  payload: unknown;
  createdAt: string;
}

export interface OpsStateResponse {
  resolvedAlertIds: string[];
  chat: OpsChatDTO[];
  activities: OpsActivityDTO[];
  opsAlerts: OpsAlertDTO[];
  /** Mốc lần mở Trung tâm điều hành TRƯỚC — null nếu chưa từng mở. */
  lastSeenAt: string | null;
}

/** Đọc toàn bộ trạng thái Command Center đã lưu của shop (gọi khi load/F5). */
export function fetchCommandCenterState() {
  return apiFetch<OpsStateResponse>("/api/command-center/state");
}

/** Đánh dấu / bỏ đánh dấu một cảnh báo "Đã xử lý" (kèm nhật ký nếu có). */
export function setCommandCenterResolved(input: {
  alertId: string;
  resolved: boolean;
  byRole?: string;
  activity?: { tag: string; message: string };
}) {
  return apiFetch<{ ok: boolean; resolved: boolean; activity: OpsActivityDTO | null }>(
    "/api/command-center/resolve",
    { method: "POST", body: JSON.stringify(input) }
  );
}

/** Tick "Đã xử lý" một cảnh báo THẬT (OpsAlert) — một chiều, ẩn tới khi tái phát. */
export function resolveCommandCenterOpsAlert(
  id: string,
  activity?: { tag: string; message: string }
) {
  return apiFetch<{ ok: boolean; activity: OpsActivityDTO | null }>(
    `/api/command-center/alerts/${id}/resolve`,
    { method: "POST", body: JSON.stringify({ activity }) }
  );
}

/** Ghi nhận "vừa xem Trung tâm điều hành" — dời mốc gắn nhãn "Mới". */
export function postCommandCenterSeen() {
  return apiFetch<{ ok: boolean; lastSeenAt: string }>(
    "/api/command-center/seen",
    { method: "POST", body: JSON.stringify({}) }
  );
}

/** Lưu một tin thảo luận mới cho một cảnh báo (kèm nhật ký nếu có). */
export function postCommandCenterChat(input: {
  alertId: string;
  role: string;
  body: unknown;
  author?: string;
  activity?: { tag: string; message: string };
}) {
  return apiFetch<{ message: OpsChatDTO; activity: OpsActivityDTO | null }>(
    "/api/command-center/chat",
    { method: "POST", body: JSON.stringify(input) }
  );
}

// ----- Cấu hình Hóa đơn điện tử & Chữ ký số (Multi-Vendor Adapter) -----
//
// Trường bí mật (secretKey, apiKey) KHÔNG bao giờ nhận về nguyên văn — chỉ có bản
// che + cờ đã-đặt. Khi lưu, để trống nghĩa là giữ nguyên khóa cũ.

export interface InvoiceConfigDTO {
  // (1) Pháp nhân & Thuế — NĐ 123/2020: hóa đơn phải mang MST + tên + địa chỉ.
  taxCode: string; // MST: 10 số hoặc 10-3 số
  companyName: string;
  companyAddress: string;
  // (2) meInvoice API
  provider: string; // MISA | VIETTEL | BKAV | CUSTOM
  partnerCode: string;
  clientId: string;
  customApiUrl: string;
  invoicePattern: string; // Mẫu số hóa đơn (TT 78/2021)
  invoiceSeries: string; // Ký hiệu hóa đơn (VD "C26TAA")
  hasSecretKey: boolean;
  secretKeyMasked: string | null;
  // Tài khoản meInvoice CỦA SHOP (multi-tenant 23/08) — quyết định pháp nhân
  // trên hóa đơn; mật khẩu chỉ trả về dạng che.
  meinvoiceUsername: string;
  hasMeinvoicePassword: boolean;
  meinvoicePasswordMasked: string | null;
  // (3) Chữ ký số — USB_TOKEN | ESIGN_CLOUD (đi tờ nháp, shop ký trên web NCC) | HSM (ký nền)
  signMethod: string;
  esignClientId: string;
  esignUsername: string;
  certSerial: string;
  hasEsignSecretKey: boolean;
  esignSecretKeyMasked: string | null;
  hasEsignPassword: boolean;
  esignPasswordMasked: string | null;
  // (4) Hóa đơn từ máy tính tiền (POS — HKD/bán lẻ, ký hiệu C26MXX)
  posProvider: string; // NCC luồng POS: MISA | VIETTEL | VNPT | BKAV
  posClientId: string;
  posCodePrefix: string; // dải mã CQT cấp sẵn
  posMachineId: string;
  posSeries: string; // ký tự thứ 4 bắt buộc là M
  hasPosSecretKey: boolean;
  posSecretKeyMasked: string | null;
  defaultInvoiceType: string; // STANDARD | POS
  /** % thuế suất GTGT mặc định cho dòng hàng chưa khai riêng ở SKU kho. */
  defaultVatRate: number;
  /** Đơn vị tính mặc định in trên hóa đơn (sàn không trả ĐVT qua API). */
  defaultUnitName: string;
  /**
   * Tên các cột bí mật mà máy chủ KHÔNG giải mã được (bí mật lưu mã hóa trong
   * DB) — form coi như chưa đặt và nhắc chủ shop nhập lại.
   */
  unreadableSecrets?: string[];
}

/** api_key riêng của một gian hàng (phục vụ đối soát hoa hồng theo shop). */
export interface InvoiceChannelKeyDTO {
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
}

export interface InvoiceConfigResponse {
  config: InvoiceConfigDTO;
  channelKeys: InvoiceChannelKeyDTO[];
}

export function fetchInvoiceConfig() {
  return apiFetch<InvoiceConfigResponse>("/api/invoice-config");
}

/** Một ký hiệu hóa đơn tài khoản meInvoice đã đăng ký với CQT. */
export interface InvoiceTemplateDTO {
  invSeries: string; // VD "1K26TYY"
  invTemplateNo: string; // mẫu số, VD "1"
  templateName: string; // VD "Hóa đơn GTGT - không mã - cơ bản"
}

/** Kéo danh sách ký hiệu từ meInvoice — nuôi dropdown chọn ký hiệu. */
export function fetchInvoiceTemplates() {
  return apiFetch<{ templates: InvoiceTemplateDTO[]; source: string }>(
    "/api/invoice-config/templates"
  );
}

/** Lưu cấu hình cấp shop. Các secret để trống = giữ nguyên khóa cũ. */
export function saveInvoiceConfig(input: {
  taxCode?: string;
  companyName?: string;
  companyAddress?: string;
  provider: string;
  signMethod: string;
  partnerCode?: string;
  clientId?: string;
  secretKey?: string;
  meinvoiceUsername?: string;
  meinvoicePassword?: string;
  customApiUrl?: string;
  invoicePattern?: string;
  invoiceSeries?: string;
  esignClientId?: string;
  esignSecretKey?: string;
  esignUsername?: string;
  esignPassword?: string;
  certSerial?: string;
  posProvider?: string;
  posClientId?: string;
  posSecretKey?: string;
  posCodePrefix?: string;
  posMachineId?: string;
  posSeries?: string;
  defaultInvoiceType?: string;
  defaultVatRate?: number;
  defaultUnitName?: string;
}) {
  return apiFetch<{ config: InvoiceConfigDTO }>("/api/invoice-config", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** Một máy tính tiền đã đăng ký — test-pos trả kèm (nếu MISA mở API danh mục)
 * để UI auto-fill Mã máy/Dải mã CQT. */
export interface PosMachineDTO {
  machineId: string | null;
  codePrefix: string | null;
  serial: string | null;
}

/** Kết quả các nút "Kiểm tra kết nối" (meInvoice / eSign / POS). */
export interface InvoiceConnectionTestResult {
  ok: boolean;
  /** Bộ khóa đã dùng: của shop hay env sandbox dùng chung. */
  source?: "shop-config" | "env-sandbox";
  message?: string;
  error?: string;
  /** Chỉ có ở test-pos, khi MISA trả được danh mục máy tính tiền. */
  machines?: PosMachineDTO[];
}

export function testMeinvoiceConnection() {
  return apiFetch<InvoiceConnectionTestResult>(
    "/api/invoice-config/test-meinvoice",
    { method: "POST" }
  );
}

// ----- Hóa đơn & Thuế: Thuế bổ sung + Báo cáo thuế -----
//
// % thuế đi qua API ở dạng PHẦN TRĂM (1.5 = 1.5%) khớp ô nhập của UI; backend
// tự đổi sang phân số khi lưu DB. Thuế sàn (platformTaxPercent) do luật ấn
// định — chỉ đọc, không có API sửa.

/** Nhân % thuế bổ sung vào LỢI NHUẬN trước thuế hay DOANH THU gốc của kỳ. */
export type TaxCalculationBase = "PROFIT" | "REVENUE";
export type TaxFilterPeriod = "MONTH" | "QUARTER" | "YEAR";

export interface TaxSettingsDTO {
  customTaxPercent: number; // % thuế bổ sung chủ shop tự ước tính
  calculationBase: TaxCalculationBase;
  filterPeriod: TaxFilterPeriod;
  platformTaxPercent: number; // thuế sàn TMĐT — hằng số luật 1.5, chỉ đọc
  /** Thuế GTGT sàn cộng thêm trên tiền quảng cáo, theo từng sàn (máy chủ bản cũ không trả). */
  adsVat?: AdsVatPlatformDTO[];
}

/** Thuế GTGT quảng cáo của một sàn: công tắc + mức %. */
export interface AdsVatPlatformDTO {
  platform: "SHOPEE" | "TIKTOK" | "LAZADA";
  enabled: boolean;
  /** Mức đang áp: mức shop tự nhập, hoặc mức mặc định hôm nay. */
  ratePercent: number;
  isCustom: boolean;
  defaultPercent: number;
  /** Lần đổi mức mặc định kế tiếp theo luật ("yyyy-mm-dd"); null = chưa có. */
  nextDefault: { from: string; percent: number } | null;
}

export function fetchTaxSettings() {
  return apiFetch<{ settings: TaxSettingsDTO }>("/api/tax/settings");
}

export function saveTaxSettings(input: {
  customTaxPercent: number;
  calculationBase: TaxCalculationBase;
  filterPeriod: TaxFilterPeriod;
}) {
  return apiFetch<{ settings: TaxSettingsDTO }>("/api/tax/settings", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** Lưu thuế GTGT quảng cáo của MỘT sàn; trường bỏ trống giữ nguyên, ratePercent null = về mặc định. */
export function saveAdsVatSetting(input: {
  platform: AdsVatPlatformDTO["platform"];
  enabled?: boolean;
  ratePercent?: number | null;
}) {
  return apiFetch<{ adsVat: AdsVatPlatformDTO[] }>("/api/tax/settings/ads-vat", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export type InvoiceLogStatus = "PENDING" | "ISSUED" | "CANCELLED" | "FAILED";

/**
 * Trạng thái phía CƠ QUAN THUẾ (worker invoice-status-sync kéo từ NCC, 03/09):
 * WAITING chờ cấp mã · SEND_ERROR gửi CQT lỗi · ACCEPTED đã cấp mã/tiếp nhận ·
 * REJECTED từ chối (tờ chưa hợp lệ — đã loại khỏi tổng VAT). null = chưa kiểm.
 */
export type CqtStatus = "WAITING" | "SEND_ERROR" | "ACCEPTED" | "REJECTED";

export interface InvoiceLogDTO {
  id: string;
  orderCode: string;
  provider: string;
  invoiceNo: string | null;
  /** Ký hiệu lúc phát hành (ký tự 2: C = có mã CQT, K = không mã). */
  invoiceSeries: string | null;
  cqtStatus: CqtStatus | null;
  cqtCheckedAt: string | null;
  /** Snapshot người mua lúc lập — null với hóa đơn đời trước 03/09. */
  buyerName: string | null;
  buyerTaxCode: string | null;
  /** Mã tra cứu NCC cấp — nuôi nút Tải PDF + tra cứu công khai meinvoice.vn. */
  transactionId: string | null;
  status: InvoiceLogStatus;
  totalAmount: number;
  vatAmount: number;
  platformTaxWithheld: number;
  errorMessage: string | null;
  /** Tầm lỗi của dòng FAILED (ACCOUNT | ORDER | TRANSIENT) — null với dòng đời trước lát 7. */
  errorScope: string | null;
  /** Số lượt lỗi riêng đơn (tầm ORDER) của hóa đơn gốc tính tới dòng này — null = chưa đếm. */
  orderErrorCount: number | null;
  /** Dòng FAILED này đã tới mức máy ngừng tự thử (lát 7) → nhãn "lượt n/n, máy đã ngừng thử". */
  autoRetryStopped: boolean;
  autoRetryMaxAttempts: number;
  /**
   * Tờ nháp đã lập trên web nhà cung cấp, đang chờ chủ shop ký theo lô (lát T1 tenant,
   * 08/10/2026 — chữ ký số từ xa / USB token không ký nền được). Nhãn "Chờ bạn ký".
   */
  awaitingSignature: boolean;
  issuedAt: string | null;
  createdAt: string;
  /** ≠ null = đây là HÓA ĐƠN ĐIỀU CHỈNH (tiền âm) cho InvoiceLog gốc có id này. */
  adjustmentForLogId: string | null;
  /** Hóa đơn gốc này đã có điều chỉnh đang chờ/đã phát hành chưa (ẩn nút). */
  hasAdjustment: boolean;
  /** Sàn đã chốt hoàn mà chưa điều chỉnh — badge đỏ + ghim đầu bảng. */
  needsAdjustment: boolean;
  /** Dữ liệu hoàn sàn báo (chỉ có khi sàn đã chốt hoàn) — nuôi hộp điều chỉnh. */
  returnInfo: {
    platformStatus: string;
    refundAmount: number;
    /** Tổng số sản phẩm sàn báo khách trả (0 = khách giữ hàng, chỉ hoàn tiền). */
    returnedItems: number;
  } | null;
}

export interface TaxReportResponse {
  settings: TaxSettingsDTO;
  /** Chỉ đường cũ: kỳ vượt 20.000 đơn — số là cận dưới. */
  truncated?: boolean;
  /** Nguồn số của khối thuế: sổ cái đơn / kéo đơn. */
  /** Số đơn trong kỳ đang chờ sổ cái tính lại. */
  ledgerPending?: number;
  summary: {
    orderCount: number;
    settledCount: number;
    grossRevenue: number;
    platformTaxActual: number; // sàn ĐÃ trích (số quyết toán thật)
    platformTaxEstimated: number; // ước tính cho phần đơn chưa quyết toán
    platformTaxTotal: number;
    /** true = shop khai thuế suất doanh nghiệp → sàn không khấu trừ, không ước 1,5%. */
    platformTaxEstimateSkipped?: boolean;
    additionalTax: number;
    additionalTaxBase: number; // cơ sở tính (doanh thu hoặc lợi nhuận)
    /** Đơn chưa có giá vốn bị loại khỏi thuế bổ sung (chỉ khi tính trên lợi nhuận). */
    additionalTaxMissingCost?: MissingCostSummary;
  };
  /** Thống kê HÓA ĐƠN của kỳ — aggregate toàn kỳ, không phải cộng từ 200 dòng. */
  invoiceSummary: {
    issuedCount: number;
    adjustmentCount: number;
    failedCount: number;
    /** Số hóa đơn sàn đã chốt hoàn mà seller CHƯA điều chỉnh — cần xử lý. */
    needsAdjustmentCount: number;
    /** Giá trị hóa đơn RÒNG (hóa đơn bán − phần đã điều chỉnh giảm). */
    invoicedAmount: number;
    /** Thuế GTGT đầu ra RÒNG của kỳ. */
    invoicedVat: number;
    /** Phần giá trị đã điều chỉnh giảm (số dương). */
    adjustedAmount: number;
    /** Tờ CQT TỪ CHỐI — không hợp lệ, đã loại khỏi tổng trên. */
    cqtRejectedCount: number;
    /** Tờ đang chờ CQT cấp mã / gửi CQT lỗi. */
    cqtWaitingCount: number;
    /** Tờ ISSUED chưa được worker kiểm lần nào. */
    cqtUncheckedCount: number;
    /** Tờ đã hủy/xóa trong kỳ. */
    cancelledCount: number;
    /** Tờ nháp đang chờ chủ shop ký trên web NCC — đếm toàn shop, không theo kỳ. */
    awaitingSignatureCount: number;
  };
  /**
   * ĐỐI CHIẾU SÓT của kỳ (03/09): đếm trên ĐƠN theo ngày giao — kỳ này giao
   * xong bao nhiêu đơn, bao nhiêu đã có hóa đơn, sót bao nhiêu, quá hạn bao nhiêu.
   */
  coverage: {
    deliveredCount: number;
    invoicedCount: number;
    missingCount: number;
    /** Chưa có hóa đơn và đã giao quá `overdueHours` giờ. */
    overdueCount: number;
    overdueHours: number;
  };
  logs: InvoiceLogDTO[];
}

/** Một dòng BẢNG KÊ HÓA ĐƠN BÁN RA — tự đủ dữ liệu để đối chiếu với CQT. */
export interface InvoiceRegisterRowDTO {
  id: string;
  issuedAt: string;
  invoiceSeries: string | null;
  invoiceNo: string | null;
  transactionId: string | null;
  kind: "SALE" | "ADJUSTMENT";
  adjustsInvoiceNo: string | null;
  adjustsInvoiceSeries: string | null;
  orderCode: string;
  channelName: ChannelName | null;
  shopName: string | null;
  buyerName: string | null;
  buyerTaxCode: string | null;
  amountWithoutVat: number;
  vatAmount: number;
  totalAmount: number;
  vatRates: number[];
  status: InvoiceLogStatus;
  cqtStatus: CqtStatus | null;
}

/** Bảng kê bán ra theo NGÀY LẬP (không giới hạn 200 dòng của /report; trần 5000). */
export function fetchInvoiceRegister(
  params?: { from?: string; to?: string },
  channel?: ChannelFilterQuery
) {
  const qs = new URLSearchParams(channelFilterToQuery(channel));
  if (params?.from && params?.to) {
    qs.set("from", params.from);
    qs.set("to", params.to);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<{ rows: InvoiceRegisterRowDTO[]; truncated: boolean }>(
    `/api/tax/invoices/register${suffix}`
  );
}

/** Báo cáo đối soát thuế của kỳ — theo khoảng ngày + bộ lọc sàn / gian (14/12/2026). */
export function fetchTaxReport(
  params?: { from?: string; to?: string },
  channel?: ChannelFilterQuery
) {
  const qs = new URLSearchParams(channelFilterToQuery(channel));
  if (params?.from && params?.to) {
    qs.set("from", params.from);
    qs.set("to", params.to);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<TaxReportResponse>(`/api/tax/report${suffix}`);
}

// ---------- SỐ LIỆU KÊ KHAI KỲ (07/09) ----------

/** Một dòng theo sàn trong bảng số liệu kê khai. */
export interface TaxDeclarationRowDTO {
  channelName: "SHOPEE" | "LAZADA" | "TIKTOK" | "OFFLINE";
  orderCount: number;
  settledCount: number;
  unsettledCount: number;
  grossRevenue: number;
  sellerVoucher: number;
  refundedAmount: number;
  /** Doanh thu tính thuế = tiền hàng − giảm giá người bán − hoàn. */
  taxableRevenue: number;
  unsettledTaxableRevenue: number;
  /** Sàn đã khấu trừ nộp thay — số thật của đơn đã đối soát. */
  taxWithheldActual: number;
  /** Số sàn ước tính cho đơn chưa đối soát. */
  taxWithheldEstimated: number;
}

export interface TaxDeclarationResponse {
  period: {
    year: number;
    quarter: 1 | 2 | 3 | 4 | null;
    key: string;
    label: string;
    deadline: { date: string; label: string; description: string; daysLeft: number };
  };
  rows: TaxDeclarationRowDTO[];
  total: TaxDeclarationRowDTO & { withheldSplit: { vat: number; pit: number } };
  annual: {
    year: number;
    taxableRevenueToDate: number;
    threshold: number;
    tier: { tier: 1 | 2 | 3 | 4; label: string; obligation: string };
    percentOfThreshold: number;
    truncated: boolean;
  };
  truncated: boolean;
  /** Số đơn đã giao chưa có mốc giao từ sàn — tạm xếp kỳ theo ngày tạo đơn. */
  missingDeliveredAt?: number;
  /** Cơ sở cắt kỳ: ngày sàn báo giao thành công / ngày tạo đơn (bản cũ không trả = ngày tạo). */
  basis?: "delivered" | "created";
  /** Nguồn số: "ledger" = sổ cái đơn (mặc định từ 30/09/2026), "orders" = kéo đơn (đường cũ). */
  /** Số đơn của shop đang chờ sổ cái tính lại — số kê khai có thể chưa đủ trong vài phút. */
  ledgerPending?: number;
}

/** Số liệu kê khai của một kỳ: quarter bỏ trống = cả năm. */
export function fetchTaxDeclaration(
  params: { year: number; quarter: number | null },
  channel?: ChannelFilterQuery
) {
  const qs = new URLSearchParams({ year: String(params.year), ...channelFilterToQuery(channel) });
  qs.set("quarter", params.quarter ? String(params.quarter) : "all");
  return apiFetch<TaxDeclarationResponse>(`/api/tax/declaration?${qs.toString()}`);
}

// ---------- SỔ DOANH THU THEO NGÀY (14/12/2026) ----------

/** Một dòng sổ doanh thu: một NGÀY × một GIAN. */
export interface RevenueBookRowDTO {
  /** "yyyy-mm-dd" theo ngày Việt Nam. */
  day: string;
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  orderCount: number;
  unsettledCount: number;
  grossRevenue: number;
  sellerVoucher: number;
  refundedAmount: number;
  /** Doanh thu tính thuế = tiền hàng − giảm giá người bán − hoàn. */
  taxableRevenue: number;
  taxWithheldActual: number;
  taxWithheldEstimated: number;
}

export interface RevenueBookResponse {
  range: { from: string; to: string };
  /** Cơ sở xếp ngày: ngày sàn báo giao thành công / ngày tạo đơn. */
  basis: "delivered" | "created";
  /** Thông tin đầu sổ lấy từ cấu hình hóa đơn (trống nếu shop chưa khai). */
  seller: { name: string | null; address: string | null; taxCode: string | null };
  rows: RevenueBookRowDTO[];
  total: Omit<RevenueBookRowDTO, "day" | "channelId" | "channelName" | "shopName">;
  /** Doanh thu tính thuế lũy kế năm TOÀN SHOP so với ngưỡng không chịu thuế (mẫu S1a chỉ cho hộ từ ngưỡng trở xuống). */
  annual: { year: number; taxableRevenueToDate: number; threshold: number };
  missingDeliveredAt: number;
  ledgerPending: number;
}

/** Sổ doanh thu bán hàng theo ngày × gian của một khoảng ngày (tối đa một năm). */
export function fetchRevenueBook(range: DateRange, channel?: ChannelFilterQuery) {
  const qs = new URLSearchParams({ ...rangeToQuery(range), ...channelFilterToQuery(channel) });
  return apiFetch<RevenueBookResponse>(`/api/tax/revenue-book?${qs.toString()}`);
}

/**
 * Câu trả lời của xuất MỘT đơn / điều chỉnh tay. Từ hóa đơn bước 5 lát 10 việc đi
 * qua làn của shop và máy chủ chờ kết quả giúp: bình thường có `log`; khi shop đang
 * có một lượt xuất dài thì máy chủ trả 202 `pending` + `message` (việc vẫn chạy,
 * kết quả về chuông) — nơi gọi hiện `message` thay cho câu báo thành công.
 */
export interface InvoiceSingleResult {
  log?: InvoiceLogDTO;
  error?: string;
  pending?: boolean;
  message?: string;
  /**
   * 202: tờ nháp đã lập trên web nhà cung cấp, chờ chủ shop ký theo lô (lát T1 tenant).
   * Không phải lỗi — `message` là câu hướng dẫn chỗ ký.
   */
  awaitingSignature?: boolean;
}

/**
 * PHÁT HÀNH hóa đơn điện tử cho một đơn hàng (thí điểm MISA 23/08). Backend
 * trả 201 khi NCC phát hành thành công, 502 kèm error khi NCC từ chối —
 * apiFetch ném ApiError cho case sau, nơi gọi hiển thị message.
 */
export function issueInvoice(orderCode: string) {
  return apiFetch<InvoiceSingleResult>("/api/tax/invoices", {
    method: "POST",
    body: JSON.stringify({ orderCode }),
  });
}

/**
 * TỜ NHÁP CHỜ CHỦ SHOP KÝ (lát T1 tenant, 08/10/2026): đếm toàn shop + hạn ký + link
 * trang ký của nhà cung cấp. Nuôi dải nhắc ở Hàng chờ xuất hóa đơn và Lịch sử hóa đơn.
 */
export interface AwaitingSignatureDTO {
  count: number;
  /** Tờ đã quá hạn ký (ngày làm việc tiếp theo kể từ ngày lập — NĐ 254/2026). */
  overdueCount: number;
  oldestAt: string | null;
  /** Trang web nơi ký (null khi không đọc được cấu hình NCC). */
  signUrl: string | null;
}

export function fetchAwaitingSignature() {
  return apiFetch<AwaitingSignatureDTO>("/api/tax/invoices/awaiting-signature");
}

/** "Tôi đã ký, kiểm ngay": máy chủ hỏi nhà cung cấp ngay cho riêng shop này (429 khi vừa kiểm). */
export function checkAwaitingSignature() {
  return apiFetch<{ checked: number; signed: number; gone: number; waiting: number; busy?: boolean }>(
    "/api/tax/invoices/awaiting-signature/check",
    { method: "POST" }
  );
}

/** Tải bản thể hiện PDF (đã ký) của hóa đơn trong nhật ký — trả base64. */
export function downloadInvoiceLogPdf(logId: string) {
  return apiFetch<{ fileName: string; base64: string }>(
    `/api/tax/invoices/${logId}/pdf`
  );
}

/** Một đơn trong HÀNG CHỜ xuất hóa đơn (đã giao thành công, chưa có hóa đơn). */
export interface InvoiceQueueRowDTO {
  orderCode: string;
  customerName: string;
  totalAmount: number;
  orderedAt: string;
  deliveredAt: string | null;
  /** Đã giao quá 48h mà chưa có hóa đơn (ngưỡng nhắc nội bộ — luật tính từ lúc giao hàng). */
  overdue: boolean;
  /** Sàn đã đối soát chưa — trigger của luồng tự động xuất. */
  isSettled: boolean;
  channelName: ChannelName;
  shopName: string;
  /** Khách yêu cầu xuất hóa đơn khi đặt (Shopee) — null = không yêu cầu. */
  invoiceRequest: { type: string; hint: string | null } | null;
  /**
   * Máy đã NGỪNG TỰ THỬ đơn này (hóa đơn bước 5 lát 7): nhà cung cấp từ chối
   * `attempts` lượt vì dữ liệu của chính đơn. Chủ shop sửa dữ liệu rồi xuất tay
   * bằng nút Xuất hóa đơn như thường. null = máy vẫn tự thử (hoặc chưa lỗi).
   */
  autoStopped: { attempts: number; lastError: string | null; lastAt: string } | null;
  /** Đơn đang nằm trong một lượt xuất chạy nền (lát 9) — không tick lại được. */
  issuing?: boolean;
}

/** Tab lọc hàng chờ: theo đối soát, hoặc chỉ đơn máy đã ngừng tự thử (lát 7). */
export type InvoiceQueueFilter = "all" | "yes" | "no" | "stopped";

/** Cỡ trang hàng chờ backend chấp nhận — 20 là mặc định. */
export type InvoiceQueuePageSize = 20 | 50 | 100;

/** Mốc tự động phát hành: ngay khi giao thành công (đúng mốc luật) | chờ sàn đối soát. */
export type InvoiceAutoIssueTrigger = "DELIVERED" | "SETTLED";

/** Trạng thái công tắc tự động phát hành — queue GET và PUT /auto-issue cùng trả. */
export interface InvoiceAutoIssueState {
  autoIssueEnabled: boolean;
  autoIssueTrigger: InvoiceAutoIssueTrigger;
  /** Khác null = worker đã NGẮT MẠCH vì lỗi cấp tài khoản — kèm lý do đã dịch. */
  autoIssuePausedAt: string | null;
  autoIssuePauseReason: string | null;
}

export interface InvoiceQueueResponse extends InvoiceAutoIssueState {
  /** Luôn true từ bước 6c (10/10/2026) — đường chờ ngay trên nút đã gỡ; giữ trường cho bản cũ. */
  bulkViaLane?: boolean;
  /** Số đơn tối đa một lần bấm ở đường chạy nền. */
  bulkMaxOrders?: number;
  /** Lô đang chạy của shop — quay lại trang vẫn thấy tiến độ. */
  activeBatchId?: string | null;
  /** Tự động lập hóa đơn ĐIỀU CHỈNH giảm khi đơn hoàn nhập kho. */
  autoAdjustEnabled: boolean;
  /** Đã đủ cấu hình tối thiểu để phát hành (ký hiệu + tài khoản meInvoice). */
  configured: boolean;
  /**
   * Cách ký của shop (lát T1 tenant, 08/10/2026): DRAFT = eSign / USB Token → Hubsell lập
   * tờ nháp, shop ký theo lô trên web NCC; AUTO = HSM ký nền; null = chưa cấu hình.
   */
  signMode?: "DRAFT" | "AUTO" | null;
  /** Tổng TOÀN hàng chờ — không đổi theo tab lọc. */
  total: number;
  /** Số đơn trong hàng chờ đã được sàn đối soát. */
  settledTotal: number;
  /** Số đơn trong hàng chờ đã giao quá `overdueHours` giờ (quá hạn lập hóa đơn). */
  overdueTotal: number;
  overdueHours: number;
  /** Số đơn trong hàng chờ máy đã ngừng tự thử (lát 7) — chip lọc "stopped". */
  stoppedTotal: number;
  /** Mức dừng tự thử (INVOICE_AUTO_ISSUE_MAX_ATTEMPTS, mặc định 3; 0 = tắt) — để ghi "3/3". */
  autoRetryMaxAttempts: number;
  /** Trang đang trả (từ 1) + cỡ trang backend đã áp. */
  page: number;
  pageSize: number;
  rows: InvoiceQueueRowDTO[];
}

export function fetchInvoiceQueue(
  settled: InvoiceQueueFilter = "all",
  page = 1,
  pageSize: InvoiceQueuePageSize = 20
) {
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (settled === "stopped") qs.set("stopped", "yes");
  else if (settled !== "all") qs.set("settled", settled);
  return apiFetch<InvoiceQueueResponse>(`/api/tax/invoice-queue?${qs}`);
}

/** Tiến độ một lượt xuất hóa đơn chạy nền (lát 9). */
export interface InvoiceBatchProgress {
  batchId: string;
  total: number;
  /** Chưa tới lượt. */
  pending: number;
  issued: number;
  failed: number;
  /** Chưa rõ kết quả — hệ thống đang tự kiểm lại với nhà cung cấp. */
  checking: number;
  /** Tờ nháp đã lập trên web NCC, chờ chủ shop ký theo lô (lát T1 tenant). */
  awaiting: number;
  cancelled: number;
  active: boolean;
  errors: Array<{ orderCode: string; error: string }>;
}

/** Bấm Xuất ở đường chạy nền: backend nhận yêu cầu rồi trả lời ngay. */
export function startInvoiceBatch(orderCodes: string[]) {
  return apiFetch<{
    batchId: string;
    queued: number;
    skipped: Array<{ orderCode: string; reason: string }>;
  }>("/api/tax/invoices/batches", {
    method: "POST",
    body: JSON.stringify({ orderCodes }),
  });
}

export function fetchInvoiceBatch(batchId: string) {
  return apiFetch<InvoiceBatchProgress>(`/api/tax/invoices/batches/${encodeURIComponent(batchId)}`);
}

/** "Dừng phần còn lại": đơn chưa tới lượt không xuất nữa; tờ đang xuất dở vẫn hoàn tất. */
export function cancelInvoiceBatch(batchId: string) {
  return apiFetch<{ cancelled: number; progress: InvoiceBatchProgress }>(
    `/api/tax/invoices/batches/${encodeURIComponent(batchId)}/cancel`,
    { method: "POST" }
  );
}

/** Công tắc tự động phát hành — gửi gì đổi nấy: bật/tắt, đổi mốc xuất, hoặc
 *  resume = gỡ ngắt mạch ("Chạy lại") sau khi đã sửa lỗi tài khoản. */
export function setInvoiceAutoIssue(patch: {
  enabled?: boolean;
  trigger?: InvoiceAutoIssueTrigger;
  resume?: boolean;
}) {
  return apiFetch<InvoiceAutoIssueState>("/api/tax/auto-issue", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

/** Bật/tắt tự động lập hóa đơn ĐIỀU CHỈNH giảm khi đơn hoàn nhập kho. */
export function setInvoiceAutoAdjust(enabled: boolean) {
  return apiFetch<{ autoAdjustEnabled: boolean }>("/api/tax/auto-adjust", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}

/**
 * Lập hóa đơn ĐIỀU CHỈNH GIẢM cho một hóa đơn đã phát hành (khách trả hàng
 * hoàn tiền — TT 91/2026). logId = id dòng hóa đơn gốc trong nhật ký.
 * mode "PLATFORM" = phạm vi theo dữ liệu hoàn sàn báo (một phần chính xác);
 * "FULL" = giảm toàn bộ.
 */
export function adjustInvoice(
  logId: string,
  mode: "PLATFORM" | "FULL",
  reason?: string
) {
  return apiFetch<InvoiceSingleResult>(
    `/api/tax/invoices/${logId}/adjust`,
    { method: "POST", body: JSON.stringify({ mode, reason }) }
  );
}

// ============================================================
// QUẢN TRỊ NỀN TẢNG (/api/admin) — chỉ tài khoản có isPlatformAdmin.
// Đây là góc nhìn CHỦ NỀN TẢNG trên toàn hệ thống, không bó theo shop.
// ============================================================

/** Số của Hubsell Packing trên trang Tổng quan HQ — backend/src/services/packing/hq-stats.ts. */
export interface PackingHqStats {
  owners: number;
  new7d: number;
  new30d: number;
  /** Đã quay ít nhất một video. */
  recorded: number;
  /** Đã mua giờ quay ít nhất một lần. */
  purchased: number;
}

export interface PlatformStats {
  users: {
    totalOwners: number;
    totalStaff: number;
    newOwners7d: number;
    newOwners30d: number;
  };
  /**
   * Khối số riêng của Hubsell Packing (27/12/2026). Các số `users` ở trên KHÔNG gồm tài khoản Packing. null = máy chủ
   * tính lỗi; không có trường = máy chủ bản cũ.
   */
  packing?: PackingHqStats | null;
  /** Chỉ gian ĐANG HOẠT ĐỘNG theo sàn (09/10/2026); gian đã ngắt ở dưới. */
  channelsByPlatform: { platform: ChannelName; count: number }[];
  /** Tổng gian đã ngắt (mọi sàn) — backend cũ không có trường này. */
  channelsDisconnected?: number;
  /** `totalApprox` = tổng là số ước từ thống kê database (bảng đơn lớn, không đếm cả bảng). */
  orders: { total: number; totalApprox?: boolean; last24h: number };
  webhooks: {
    shopee: { status: string; count: number }[];
    tiktok: { status: string; count: number }[];
    misa: { status: string; count: number }[];
  };
}

export function fetchPlatformStats() {
  return apiFetch<PlatformStats>("/api/admin/stats");
}

/** Dashboard điều hành (GĐ5) — biểu đồ đăng ký, phân bố chăm sóc, gia hạn. */
export interface PlatformOverviewResponse {
  totals: {
    owners: number;
    newOwners30d: number;
    /** Shop có đơn phát sinh trong 30 ngày. */
    active30d: number;
    activePct: number;
    churnRisk: number;
    churned: number;
    churnedPct: number;
  };
  signupsByWeek: { weekStart: string; label: string; count: number }[];
  careDistribution: { status: PlatformCareStatus; count: number }[];
  /** Gia hạn gói qua Ví Hubsell — khung demo chờ thương mại hóa. */
  renewals: {
    countTotal: number;
    amountTotal: number;
    count30d: number;
    amount30d: number;
  };
}

export function fetchPlatformOverview() {
  return apiFetch<PlatformOverviewResponse>("/api/admin/overview");
}

/** Trạng thái chăm sóc khách hàng (CRM nội bộ Hubsell — khớp enum backend). */
export type PlatformCareStatus =
  | "NEW"
  | "CONTACTED"
  | "ACTIVE"
  | "CHURN_RISK"
  | "CHURNED";

/** Ai đặt trạng thái chăm sóc lần gần nhất — tay, hay hệ thống tự chuyển theo thuê bao (22/10/2026). */
export type PlatformCareStatusSource = "MANUAL" | "AUTO_PAYMENT" | "AUTO_EXPIRED";

/** Hồ sơ chăm sóc — null khi chưa ai đụng tới khách này (ngầm định NEW). */
export interface PlatformCareInfo {
  status: PlatformCareStatus;
  statusSource: PlatformCareStatusSource;
  /** Lúc trạng thái đổi lần gần nhất (sửa ghi chú/phụ trách không đụng). */
  statusChangedAt: string;
  note: string | null;
  updatedAt: string;
  assignee: { id: string; fullName: string } | null;
}

export interface PlatformUserRow {
  id: string;
  email: string;
  username: string | null;
  /** SĐT chuẩn E.164 (vd "+84912345678") — null với user cũ/đăng ký Google. */
  phone: string | null;
  /** Mức chi quảng cáo/tháng khách tự chọn lúc đăng ký web (từ 12/11/2026) — null với Google/app/khách cũ. */
  adSpendBand: string | null;
  fullName: string;
  country: string;
  createdAt: string;
  hasGoogle: boolean;
  staffCount: number;
  channelCount: number;
  productCount: number;
  orderCount: number;
  /** Đơn gần nhất trên mọi gian của shop — tín hiệu "còn hoạt động". */
  /** Đăng nhập gần nhất — auth chạm tối đa 1 lần/6 giờ; null = chưa ghi nhận (tích lũy từ 13/08/2026). */
  lastActiveAt: string | null;
  care: PlatformCareInfo | null;
  /** Gói hiện tại — nhảy theo mỗi lần kế toán ghi nhận thanh toán bên /admin/plans. */
  plan: {
    code: string;
    name: string;
    isTrial: boolean;
    /** null = vô thời hạn. */
    currentPeriodEnd: string | null;
  } | null;
  /** Tổng tiền gói ĐÃ THU của khách này (mọi lần thanh toán) — căn cứ hoa hồng sale. */
  paidTotal: number;
  paidCount: number;
}

export interface PlatformUsersResponse {
  total: number;
  page: number;
  pageSize: number;
  users: PlatformUserRow[];
}

export function fetchPlatformUsers(params?: {
  page?: number;
  pageSize?: number;
  careStatus?: PlatformCareStatus;
  /** Tìm nhanh theo tên / email / SĐT / username. */
  q?: string;
  /** Chỉ khách CHƯA có SĐT (vào bằng Google chưa bổ sung). */
  noPhone?: boolean;
  /** Lọc theo sản phẩm: khách Hubsell hay tài khoản chỉ quay video (Hubsell Packing). Không truyền = tất cả. */
  product?: "hubsell" | "packing";
}) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params?.careStatus) qs.set("careStatus", params.careStatus);
  if (params?.q) qs.set("q", params.q);
  if (params?.noPhone) qs.set("noPhone", "1");
  if (params?.product) qs.set("product", params.product);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<PlatformUsersResponse>(`/api/admin/users${suffix}`);
}

// ---------- Đổi sản phẩm của tài khoản — Hubsell Packing lát 2 (backend/src/services/packing/convert.ts) ----------

export interface ConversionState {
  /** packing = chỉ quay video · hubsell = Hubsell còn dùng được · hubsell-expired = Hubsell hết hạn quá ân hạn. */
  account: "packing" | "hubsell" | "hubsell-expired";
  canOpenHubsell: boolean;
  /** trial = vào gói mặc định với kỳ dùng thử · restore = về gói + hạn cũ trước khi chuyển sang chỉ quay video. */
  openMode: "trial" | "restore" | null;
  trialDays: number | null;
  canSwitchToPacking: boolean;
  switchBlockedBy: "not-hubsell" | "channels" | "paid" | "staff" | "admin" | null;
  /** Tiến độ gắn video cũ vào đơn; null = không trong cửa sổ gắn. */
  rematch: { matched: number; left: number | null; lastRunAt: string | null; until: string } | null;
}

export function fetchConversion() {
  return apiFetch<ConversionState>("/api/subscription/conversion");
}

export function openHubsell() {
  return apiFetch<{ ok: true; changed: boolean; mode: "trial" | "restore" | null; state: ConversionState }>(
    "/api/subscription/open-hubsell",
    { method: "POST", body: JSON.stringify({}) }
  );
}

/** Khách đã tick câu đồng ý về video trong hộp xác nhận → máy chủ ghi đồng ý. */
export function switchToPackingOnly() {
  return apiFetch<{ ok: true; changed: boolean; state: ConversionState }>("/api/subscription/to-packing", {
    method: "POST",
    body: JSON.stringify({ acceptVideoTerms: true }),
  });
}

// ---------- HQ: công tắc vận hành (27/12/2026) — backend/src/routes/admin-switches.ts ----------

export interface RuntimeSwitchChoice {
  value: string;
  label: string;
}

export type RuntimeSwitchItem = {
  key: string;
  label: string;
  help: string;
  /** Giá trị của biến môi trường trên máy chủ (mặc định khi không có dòng đè). */
  envValue: string;
  envLabel: string;
  /** Dòng đè trong bảng; null = đang theo biến môi trường. */
  override: { value: string; note: string | null; updatedBy: string | null; updatedAt: string } | null;
  /** Giá trị máy chủ đang dùng thật. */
  effective: string;
  effectiveLabel: string;
} & (
  | { kind: "choice"; choices: RuntimeSwitchChoice[] }
  | { kind: "int"; emptyLabel: string; zeroLabel: string }
  | { kind: "url"; emptyLabel: string }
);

export function fetchRuntimeSwitches() {
  return apiFetch<{ refreshSeconds: number; switches: RuntimeSwitchItem[] }>("/api/admin/switches");
}

/** value null = bỏ dòng đè (về biến môi trường); chuỗi rỗng = ép về trống. */
export function saveRuntimeSwitch(key: string, value: string | null, note: string) {
  return apiFetch<{ ok: true; switch: RuntimeSwitchItem }>(`/api/admin/switches/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: JSON.stringify({ value, note }),
  });
}

/** Thành viên khu điều hành (chủ nền tảng + nhân viên) — cho ô "người phụ trách". */
export interface HqMember {
  id: string;
  fullName: string;
  staffUsername: string | null;
}

export function fetchHqStaff() {
  return apiFetch<{ members: HqMember[] }>("/api/admin/hq-staff");
}

/** Cập nhật hồ sơ chăm sóc — trường vắng mặt giữ nguyên; assigneeId null = bỏ phân công. */
export function updateCustomerCare(
  userId: string,
  data: { status?: PlatformCareStatus; assigneeId?: string | null; note?: string }
) {
  return apiFetch<{ care: PlatformCareInfo }>(
    `/api/admin/customers/${userId}/care`,
    { method: "PATCH", body: JSON.stringify(data) }
  );
}

// ---------- Lead tư vấn từ landing (hq.customers) ----------

/** Vòng đời lead tư vấn — khớp enum ConsultLeadStatus backend. */
export type ConsultLeadStatus = "NEW" | "CONTACTED" | "CONVERTED" | "DROPPED";

export interface ConsultLeadRow {
  id: string;
  name: string;
  email: string;
  /** Đã chuẩn hóa E.164 lúc nhận form ("+84965863292"). */
  phone: string;
  /** "pricing-enterprise" (card Enterprise) | "floating-consult" (dock nổi). */
  source: string;
  status: ConsultLeadStatus;
  note: string | null;
  assignee: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
  /** Tài khoản match theo email/SĐT — null = khách chưa đăng ký. Gói ở đây là
   *  gói THẬT hiện tại (Subscription), không phải gói khách hỏi tư vấn. */
  account: {
    userId: string;
    fullName: string;
    registeredAt: string;
    planCode: string | null;
    planName: string | null;
    isTrial: boolean;
  } | null;
}

export interface ConsultLeadsResponse {
  total: number;
  /** Tổng lead đang NEW toàn hệ (không theo bộ lọc) — badge tab. */
  newCount: number;
  page: number;
  pageSize: number;
  leads: ConsultLeadRow[];
}

export function fetchConsultLeads(params?: {
  page?: number;
  pageSize?: number;
  status?: ConsultLeadStatus;
}) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params?.status) qs.set("status", params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<ConsultLeadsResponse>(`/api/admin/consult-leads${suffix}`);
}

export function updateConsultLead(
  id: string,
  data: { status?: ConsultLeadStatus; assigneeId?: string | null; note?: string }
) {
  return apiFetch<{ lead: ConsultLeadRow }>(`/api/admin/consult-leads/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// ---------- Yêu cầu hỗ trợ (khách đã đăng nhập) ----------

/** Vòng đời yêu cầu hỗ trợ — khớp enum SupportRequestStatus backend. */
export type SupportRequestStatus = "NEW" | "IN_PROGRESS" | "DONE";

/** Bản khách thấy: không có ghi chú nội bộ / người phụ trách. */
export interface MySupportRequest {
  id: string;
  requesterName: string;
  content: string;
  status: SupportRequestStatus;
  /** Câu trả lời của Hubsell — null khi chưa trả lời. */
  reply: string | null;
  /** Số ảnh đang còn trong kho (0 sau khi dọn 7 ngày). */
  attachmentCount: number;
  /** Đã dọn ảnh theo chính sách 7 ngày sau khi xong. */
  attachmentsPurgedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Gửi yêu cầu hỗ trợ. `phoneNumber` chỉ gửi khi tài khoản chưa có SĐT. */
export function createSupportRequest(data: {
  content: string;
  phoneNumber?: string;
  country?: string;
}) {
  return apiFetch<{ request: MySupportRequest; phoneSaved: string | null }>(
    "/api/support-requests",
    { method: "POST", body: JSON.stringify(data) }
  );
}

/** Mở hộp = đã xem: backend đóng dấu customerSeenAt, chấm đỏ tắt. */
export function fetchMySupportRequests() {
  return apiFetch<{
    requests: MySupportRequest[];
    /** false khi máy chủ chưa nối Supabase Storage → FE ẩn ô chọn ảnh. */
    attachmentsEnabled: boolean;
    attachmentMax: number;
  }>("/api/support-requests/mine");
}

/**
 * Tải một ảnh (đã nén trên trình duyệt) đính kèm yêu cầu vừa gửi. Thân request
 * là ảnh thô, Content-Type = kiểu ảnh (backend express.raw).
 */
export function uploadSupportAttachment(requestId: string, image: Blob) {
  return apiFetch<{ attachmentCount: number }>(
    `/api/support-requests/${requestId}/attachments`,
    { method: "POST", headers: { "Content-Type": image.type }, body: image }
  );
}

/** Số yêu cầu có trả lời mới chưa xem — nuôi chấm đỏ trên avatar. */
export function fetchMySupportUnreadCount() {
  return apiFetch<{ count: number }>("/api/support-requests/mine/unread-count");
}

/** Bản HQ (hq.customers): kèm tài khoản, người phụ trách, ghi chú nội bộ. */
export interface AdminSupportRequestRow {
  id: string;
  requesterName: string;
  content: string;
  /** SĐT snapshot lúc gửi (E.164) — null = khách chưa để lại số. */
  phone: string | null;
  status: SupportRequestStatus;
  reply: string | null;
  note: string | null;
  assignee: { id: string; fullName: string } | null;
  attachmentCount: number;
  attachmentsPurgedAt: string | null;
  createdAt: string;
  updatedAt: string;
  account: {
    userId: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    planCode: string | null;
    planName: string | null;
    isTrial: boolean;
    channelCount: number;
  };
}

export interface AdminSupportRequestsResponse {
  total: number;
  /** Tổng yêu cầu đang NEW toàn hệ (không theo bộ lọc) — badge tab. */
  newCount: number;
  page: number;
  pageSize: number;
  requests: AdminSupportRequestRow[];
}

export function fetchAdminSupportRequests(params?: {
  page?: number;
  pageSize?: number;
  status?: SupportRequestStatus;
}) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
  if (params?.status) qs.set("status", params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<AdminSupportRequestsResponse>(`/api/admin/support-requests${suffix}`);
}

/** Link xem ảnh đính kèm (ký, hết hạn 10 phút) — chỉ gọi khi mở hộp xử lý. */
export function fetchAdminSupportAttachmentUrls(id: string) {
  return apiFetch<{ urls: string[]; purgedAt: string | null }>(
    `/api/admin/support-requests/${id}/attachment-urls`
  );
}

export function updateAdminSupportRequest(
  id: string,
  data: {
    status?: SupportRequestStatus;
    assigneeId?: string | null;
    reply?: string;
    note?: string;
  }
) {
  return apiFetch<{ request: AdminSupportRequestRow }>(`/api/admin/support-requests/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// ---------- Kế toán nội bộ (hq.finance) ----------

export interface PlatformWithdrawalRow {
  id: string;
  amount: number;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewNote: string | null;
  processedAt: string | null;
  createdAt: string;
  user: { id: string; email: string | null; fullName: string };
}

export interface PlatformFinanceResponse {
  wallet: {
    /** Tổng số dư mọi Ví Hubsell = khoản nền tảng đang NỢ người dùng. */
    totalBalance: number;
    totalCommission: number;
    commissionCount: number;
    totalPaidOut: number;
    paidOutCount: number;
    pendingAmount: number;
    pendingCount: number;
  };
  pendingWithdrawals: PlatformWithdrawalRow[];
  processedWithdrawals: PlatformWithdrawalRow[];
}

export function fetchPlatformFinance() {
  return apiFetch<PlatformFinanceResponse>("/api/admin/finance");
}

export function approveWithdrawal(id: string, reviewNote?: string) {
  return apiFetch<{ withdrawal: PlatformWithdrawalRow }>(
    `/api/admin/withdrawals/${id}/approve`,
    { method: "POST", body: JSON.stringify({ reviewNote }) }
  );
}

export function rejectWithdrawal(id: string, reviewNote: string) {
  return apiFetch<{ withdrawal: PlatformWithdrawalRow }>(
    `/api/admin/withdrawals/${id}/reject`,
    { method: "POST", body: JSON.stringify({ reviewNote }) }
  );
}

// ---------- Sổ quỹ nội bộ (GĐ5 — hq.finance) ----------

export type LedgerDirection = "IN" | "OUT";
export type LedgerSource = "SUBSCRIPTION" | "REFERRAL_PAYOUT" | "OTHER";
export type LedgerInvoiceStatus = "NONE" | "PENDING" | "ISSUED";

export interface PlatformLedgerEntry {
  id: string;
  direction: LedgerDirection;
  source: LedgerSource;
  /** Luôn DƯƠNG — chiều tiền do direction quyết định. */
  amount: number;
  note: string | null;
  invoiceStatus: LedgerInvoiceStatus;
  invoiceNo: string | null;
  occurredAt: string;
  createdByName: string;
  /** Khác null = bút toán TỰ SINH từ duyệt lệnh rút (không sửa tiền/xoá được). */
  withdrawalRequestId: string | null;
  /** Khác null = bút toán TỰ SINH từ thanh toán gói (khóa tiền/ngày, cấm xoá —
   *  nhưng VẪN sửa được trạng thái/số hóa đơn: nghĩa vụ hóa đơn nằm trên sổ). */
  packagePaymentId: string | null;
  /** TransactionID meInvoice khi khoản thu xuất HĐĐT qua API — có = tải được PDF. */
  einvoiceTransactionId: string | null;
  /** ---- Tự xuất + gửi email hóa đơn bán gói (06/10) ---- */
  /** Người mua đã in lên hóa đơn (snapshot lúc phát hành). */
  invoiceBuyerName: string | null;
  invoiceBuyerTaxCode: string | null;
  /** Số lượt máy đã thử; lỗi lượt gần nhất (null = OK); mốc thử gần nhất. */
  einvoiceAutoAttempts: number;
  einvoiceAutoError: string | null;
  einvoiceAutoTriedAt: string | null;
  /** Email hóa đơn gửi khách: địa chỉ, mốc gửi xong (null = chưa), lỗi gần nhất. */
  invoiceEmailTo: string | null;
  invoiceEmailSentAt: string | null;
  invoiceEmailError: string | null;
  /** Khoản mục CHI (key HQ_EXPENSE_CATEGORIES) — null với khoản thu/dòng cũ. */
  expenseCategory: string | null;
  /** Chứng từ đầu vào của phiếu CHI — cho bảng kê mua vào của kế toán. */
  vendorName: string | null;
  vendorTaxCode: string | null;
  inputInvoiceNo: string | null;
  paymentMethod: HqPaymentMethod | null;
  recurringExpenseId: string | null;
  customer: { id: string; email: string | null; fullName: string } | null;
  /** Khoản mua gói qua App Store: đã xuất hóa đơn đủ giá nhưng tiền CHƯA về —
   *  không cộng vào Tổng THU (chỉ có trong GET /finance/ledger, 17/11/2026). */
  awaitingApple?: boolean;
  /** Khoản BÁN gói qua App Store (đã hay chưa được Apple trả) — doanh thu, không phải tiền quỹ. */
  appleSale?: boolean;
  /** Đợt Apple chuyển: trên khoản bán = đã được trả; trên bút toán không có packagePaymentId = bút toán của đợt. */
  appleSettlementId?: string | null;
  /** Ngày Apple chuyển dự kiến (ƯỚC, yyyy-mm-dd) — null khi ngoài bảng lịch tài chính. */
  applePayout?: { fiscalMonthEnd: string; expected: string; deadline: string } | null;
  /** Khoản thu gói do HQ tự bấm xác nhận, chưa có hóa đơn → có nút "Hủy ghi nhận". */
  voidablePayment?: boolean;
}

/** Hủy ghi nhận một khoản thu gói HQ bấm tay: gỡ thì đổi những gì (xem trước) / đã đổi gì. */
export interface VoidPaymentSummary {
  entryId: string;
  customer: { id: string; email: string | null; fullName: string } | null;
  amount: number;
  note: string | null;
  occurredAt: string;
  planName: string;
  cycle: BillingCycle;
  periodEndBefore: string | null;
  periodEndAfter: string;
  /** Số khoản thanh toán ghi sau phải dời kỳ theo. */
  shiftedPayments: number;
  /** Tờ của dòng trên meinvoice.vn; UNKNOWN = chưa hỏi được MISA (chỉ ở bản xem trước). */
  invoiceDraft: "NOT_USED" | "NO_DRAFT" | "DRAFT" | "DELETED" | "SIGNED" | "UNKNOWN";
  commission: { amount: number; referrerLabel: string; recoverable: boolean } | null;
}

export function previewVoidLedgerPayment(ledgerEntryId: string) {
  return apiFetch<{ preview: VoidPaymentSummary }>(
    `/api/admin/finance/ledger/${ledgerEntryId}/void-payment`
  );
}

export function voidLedgerPayment(ledgerEntryId: string) {
  return apiFetch<{ ok: true; done: VoidPaymentSummary }>(
    `/api/admin/finance/ledger/${ledgerEntryId}/void-payment`,
    { method: "POST" }
  );
}

/** Khoản bán qua App Store còn chờ Apple chuyển (hộp ghi nhận đợt Apple chuyển). */
export interface AppleReceivableItem {
  id: string;
  amount: number;
  occurredAt: string;
  note: string | null;
  invoiceNo: string | null;
  customer: { fullName: string; email: string | null } | null;
  applePayout: { fiscalMonthEnd: string; expected: string; deadline: string } | null;
}

export interface AppleSettlementMath {
  gross: number;
  bank: number;
  tax: number;
  commission: number;
  commissionRate: number;
  unusualRate: boolean;
}

export function fetchAppleReceivables() {
  return apiFetch<{ items: AppleReceivableItem[] }>("/api/admin/finance/apple-receivables");
}

export function createAppleSettlement(data: {
  entryIds: string[];
  /** yyyy-mm-dd */
  receivedOn: string;
  bankAmount: number;
  taxWithheldAmount: number;
  bankRef?: string;
  reportRef?: string;
  note?: string;
  dryRun?: boolean;
}) {
  return apiFetch<{ id?: string; math: AppleSettlementMath; saleCount?: number }>(
    "/api/admin/finance/apple-settlements",
    { method: "POST", body: JSON.stringify(data) }
  );
}

export function cancelAppleSettlement(id: string) {
  return apiFetch<{ ok: true; removedEntries: number; reopenedSales: number }>(
    `/api/admin/finance/apple-settlements/${id}`,
    { method: "DELETE" }
  );
}

export type HqPaymentMethod = "BANK" | "CASH";

/** Danh mục một khoản chi cố định hàng tháng (thuê VP, lương, phần mềm...). */
export interface HqRecurringExpense {
  id: string;
  name: string;
  category: string;
  vendorName: string | null;
  /** Số tiền DỰ KIẾN — chỉ để prefill phiếu chi, số thật theo chứng từ. */
  expectedAmount: number;
  /** Hạn chi hàng tháng (1–28). */
  dayOfMonth: number;
  note: string | null;
  active: boolean;
}

/** Dòng checklist chi cố định của THÁNG đang xem trong GET /finance/ledger. */
export interface HqRecurringStatusRow {
  id: string;
  name: string;
  category: string;
  vendorName: string | null;
  expectedAmount: number;
  dayOfMonth: number;
  note: string | null;
  /** Bút toán đã ghi trong tháng — null = tháng này CHƯA chi khoản này. */
  loggedEntry: { id: string; amount: number; occurredAt: string } | null;
}

export interface PlatformLedgerResponse {
  /** Ngày đầu / ngày cuối kỳ đang xem ("yyyy-mm-dd", tính cả hai đầu). */
  from: string;
  to: string;
  /** "YYYY-MM" khi kỳ là TRỌN một tháng; quý/năm/khoảng tùy chọn = null. */
  month: string | null;
  /** in/out/net = tiền ĐÃ vào/ra tài khoản; khoản App Store của kỳ tách ở appleAwaitingInPeriod. */
  totals: { in: number; out: number; net: number; pendingInvoices: number; appleAwaitingInPeriod: number };
  /** Toàn bộ khoản App Store Apple chưa chuyển về (không theo kỳ). */
  appleReceivable: {
    amount: number;
    count: number;
    oldestAt: string | null;
    /** Gom theo đợt Apple chuyển dự kiến (ƯỚC), sớm trước; expected null = ngoài bảng lịch. */
    payouts: { expected: string | null; deadline: string | null; amount: number; count: number }[];
  };
  /** Cơ cấu CHI theo khoản mục trong kỳ, giảm dần theo tiền. */
  byCategory: { key: string; out: number }[];
  /** Checklist chi phí cố định — chỉ có khi kỳ là trọn một tháng (chỉ danh mục active). */
  recurring: HqRecurringStatusRow[];
  entries: PlatformLedgerEntry[];
}

export function fetchPlatformLedger(range: { from: Date; to: Date }) {
  const qs = new URLSearchParams(rangeToQuery(range)).toString();
  return apiFetch<PlatformLedgerResponse>(`/api/admin/finance/ledger?${qs}`);
}

export function createLedgerEntry(data: {
  direction: LedgerDirection;
  source: Exclude<LedgerSource, "REFERRAL_PAYOUT">;
  amount: number;
  note?: string;
  customerEmail?: string;
  occurredAt?: string;
  invoiceStatus?: LedgerInvoiceStatus;
  invoiceNo?: string;
  /** Các trường phiếu CHI (direction=OUT). */
  expenseCategory?: string;
  vendorName?: string;
  vendorTaxCode?: string;
  inputInvoiceNo?: string;
  paymentMethod?: HqPaymentMethod;
  recurringExpenseId?: string;
}) {
  return apiFetch<{ entry: PlatformLedgerEntry }>("/api/admin/finance/ledger", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateLedgerEntry(
  id: string,
  data: {
    note?: string | null;
    invoiceStatus?: LedgerInvoiceStatus;
    invoiceNo?: string;
    occurredAt?: string;
    amount?: number;
    expenseCategory?: string;
    vendorName?: string;
    vendorTaxCode?: string;
    inputInvoiceNo?: string;
    paymentMethod?: HqPaymentMethod;
  }
) {
  return apiFetch<{ entry: PlatformLedgerEntry }>(
    `/api/admin/finance/ledger/${id}`,
    { method: "PATCH", body: JSON.stringify(data) }
  );
}

export function deleteLedgerEntry(id: string) {
  return apiFetch<{ ok: true }>(`/api/admin/finance/ledger/${id}`, {
    method: "DELETE",
  });
}

// ---------- Hóa đơn đầu vào của công ty (hq.finance) ----------

export interface HqInputInvoiceFile {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  kind: "XML" | "PDF" | "IMAGE";
  createdAt: string;
}

export interface HqInputInvoice {
  id: string;
  invoiceNo: string | null;
  invoiceSerial: string | null;
  /** "yyyy-mm-dd" — null khi máy chưa đọc được ngày. */
  invoiceDate: string | null;
  sellerName: string | null;
  sellerTaxCode: string | null;
  /** NCC nước ngoài → bảng kê thuế nhà thầu, không vào bảng kê GTGT. */
  isForeign: boolean;
  description: string | null;
  /** Số VND (đã quy đổi nếu ngoại tệ). */
  subtotal: number;
  vatRate: string | null;
  vatAmount: number;
  total: number;
  currency: string | null;
  amountOriginal: number | null;
  fxRate: number | null;
  paymentMethod: HqPaymentMethod | null;
  expenseCategory: string | null;
  /** XML = parser chuẩn TCTN; AI = Claude đọc; MANUAL = nhập tay/chưa đọc. */
  source: "XML" | "AI" | "MANUAL";
  reviewStatus: "PENDING" | "APPROVED";
  readerNote: string | null;
  /** Kỳ đã khai (VD "2026-Q3") — null = chưa khai thuế. */
  declaredPeriod: string | null;
  declaredAt: string | null;
  declaredByName: string | null;
  ledgerEntryId: string | null;
  createdByName: string;
  createdAt: string;
  files: HqInputInvoiceFile[];
}

export interface HqInputInvoiceListResponse {
  items: HqInputInvoice[];
  totals: {
    count: number;
    total: number;
    vat: number;
    pending: number;
    undeclared: number;
    foreign: number;
  };
  storageReady: boolean;
  aiReady: boolean;
}

export function fetchHqInputInvoices(params: {
  from?: string;
  to?: string;
  declared?: "all" | "no" | "yes";
}) {
  const q = new URLSearchParams();
  if (params.from) q.set("from", params.from);
  if (params.to) q.set("to", params.to);
  if (params.declared && params.declared !== "all") q.set("declared", params.declared);
  const suffix = q.toString() ? `?${q}` : "";
  return apiFetch<HqInputInvoiceListResponse>(`/api/admin/finance/input-invoices${suffix}`);
}

export interface HqInputInvoiceUploadResult {
  fileName: string;
  status: "created" | "merged" | "error";
  invoiceId?: string;
  message?: string;
}

/** Nạp nhiều tệp hóa đơn (multipart — không qua apiFetch vì Content-Type JSON). */
export async function uploadHqInputInvoices(files: File[]) {
  const token = getToken();
  const form = new FormData();
  for (const f of files) form.append("files", f, f.name);
  const res = await fetch(`${API_URL}/api/admin/finance/input-invoices/upload`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as { results: HqInputInvoiceUploadResult[] };
}

export function updateHqInputInvoice(
  id: string,
  data: Partial<{
    invoiceNo: string | null;
    invoiceSerial: string | null;
    invoiceDate: string | null;
    sellerName: string | null;
    sellerTaxCode: string | null;
    isForeign: boolean;
    description: string | null;
    subtotal: number;
    vatRate: string | null;
    vatAmount: number;
    total: number;
    paymentMethod: HqPaymentMethod | null;
    expenseCategory: string | null;
    approve: true;
    declaredPeriod: string | null;
  }>
) {
  return apiFetch<{ invoice: HqInputInvoice }>(`/api/admin/finance/input-invoices/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function declareHqInputInvoices(ids: string[], period: string | null) {
  return apiFetch<{ count: number }>("/api/admin/finance/input-invoices/declare", {
    method: "POST",
    body: JSON.stringify({ ids, period }),
  });
}

export function deleteHqInputInvoice(id: string) {
  return apiFetch<{ ok: true }>(`/api/admin/finance/input-invoices/${id}`, {
    method: "DELETE",
  });
}

export function fetchHqInputInvoiceFileUrl(invoiceId: string, fileId: string) {
  return apiFetch<{ url: string }>(
    `/api/admin/finance/input-invoices/${invoiceId}/files/${fileId}/url`
  );
}

/** Tải zip bộ chứng từ (tệp gốc + bảng kê CSV) — trả Blob để FE tự lưu. */
export async function exportHqInputInvoices(ids: string[], label: string): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`${API_URL}/api/admin/finance/input-invoices/export`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ ids, label }),
  });
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.blob();
}

// ---------- Chi phí cố định hàng tháng (hq.finance) ----------

export function fetchRecurringExpenses() {
  return apiFetch<{ items: HqRecurringExpense[] }>(
    "/api/admin/finance/recurring-expenses"
  );
}

export function createRecurringExpense(data: {
  name: string;
  category: string;
  expectedAmount: number;
  dayOfMonth: number;
  vendorName?: string;
  note?: string;
}) {
  return apiFetch<{ item: HqRecurringExpense }>(
    "/api/admin/finance/recurring-expenses",
    { method: "POST", body: JSON.stringify(data) }
  );
}

export function updateRecurringExpense(
  id: string,
  data: {
    name?: string;
    category?: string;
    expectedAmount?: number;
    dayOfMonth?: number;
    vendorName?: string | null;
    note?: string | null;
    active?: boolean;
  }
) {
  return apiFetch<{ item: HqRecurringExpense }>(
    `/api/admin/finance/recurring-expenses/${id}`,
    { method: "PATCH", body: JSON.stringify(data) }
  );
}

export function deleteRecurringExpense(id: string) {
  return apiFetch<{ ok: true }>(`/api/admin/finance/recurring-expenses/${id}`, {
    method: "DELETE",
  });
}

// ---------- Checklist Lịch thuế (hq.finance) ----------

export interface TaxCheckItem {
  itemKey: string;
  doneAt: string;
  doneByName: string;
}

export function fetchTaxChecklist() {
  return apiFetch<{ items: TaxCheckItem[] }>(
    "/api/admin/finance/tax-checklist"
  );
}

export function setTaxCheckItem(itemKey: string, done: boolean) {
  return apiFetch<{ item: TaxCheckItem | null }>(
    `/api/admin/finance/tax-checklist/${itemKey}`,
    { method: "PUT", body: JSON.stringify({ done }) }
  );
}

// ---------- HĐĐT của chính Hubsell (bán gói — tab Sổ quỹ HQ) ----------

export interface HqInvoiceConfig {
  id: string;
  taxCode: string | null;
  companyName: string | null;
  companyAddress: string | null;
  invoicePattern: string | null;
  invoiceSeries: string | null;
  meinvoiceUsername: string | null;
  signMethod: string;
  esignClientId: string | null;
  esignUsername: string | null;
  certSerial: string | null;
  vatMode: string;
  /** Tự phát hành HĐĐT khi ghi nhận thanh toán gói (chỉ bút toán từ mốc autoIssueEnabledAt). */
  autoIssueEnabled: boolean;
  autoIssueEnabledAt: string | null;
  /** Tự gửi email PDF hóa đơn cho khách khi có số. */
  autoEmailEnabled: boolean;
  hasMeinvoicePassword: boolean;
  hasEsignSecretKey: boolean;
  hasEsignPassword: boolean;
}

export interface HqInvoiceConfigResponse {
  config: HqInvoiceConfig;
  /** Danh sách trường còn thiếu để phát hành được — [] = sẵn sàng. */
  missing: string[];
  /** Chốt an toàn MISA_ALLOW_PUBLISH trên server đã bật chưa. */
  publishAllowed: boolean;
}

export function fetchHqInvoiceConfig() {
  return apiFetch<HqInvoiceConfigResponse>("/api/admin/finance/invoice-config");
}

export function updateHqInvoiceConfig(data: {
  taxCode?: string;
  companyName?: string;
  companyAddress?: string;
  invoicePattern?: string;
  invoiceSeries?: string;
  meinvoiceUsername?: string;
  /** Chuỗi rỗng = GIỮ mật khẩu cũ. */
  meinvoicePassword?: string;
  signMethod?: string;
  esignClientId?: string;
  esignSecretKey?: string;
  esignUsername?: string;
  esignPassword?: string;
  certSerial?: string;
  vatMode?: string;
  autoIssueEnabled?: boolean;
  /** ISO — mốc "áp dụng cho khoản thu phát sinh từ"; bỏ trống = giữ mốc cũ / lấy lúc bật. */
  autoIssueFrom?: string;
  autoEmailEnabled?: boolean;
}) {
  return apiFetch<HqInvoiceConfigResponse>("/api/admin/finance/invoice-config", {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function testHqInvoiceConnection() {
  return apiFetch<{ ok: true; meinvoiceTokenLength: number }>(
    "/api/admin/finance/invoice-config/test",
    { method: "POST" }
  );
}

export function issueHqInvoice(
  ledgerEntryId: string,
  data: {
    buyerName: string;
    buyerTaxCode?: string;
    buyerAddress?: string;
    buyerEmail?: string;
    itemName: string;
  }
) {
  return apiFetch<{
    entry: PlatformLedgerEntry;
    invoiceNo: string | null;
    transactionId: string | null;
    /** true = phát hành đã nhận nhưng meInvoice chưa cấp số (cấp trễ). */
    pendingNumber: boolean;
    /** true = eSign/USB: đã đẩy TỜ NHÁP lên meinvoice.vn, chờ chủ nền tảng ký trên web (08/10). */
    webDraft?: boolean;
    /** Lời nhắn chờ ký (khi webDraft) — cùng chuỗi ghi ở einvoiceAutoError. */
    message?: string | null;
  }>(`/api/admin/finance/ledger/${ledgerEntryId}/issue-invoice`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function downloadHqInvoicePdf(ledgerEntryId: string) {
  return apiFetch<{ fileName: string; base64: string }>(
    `/api/admin/finance/ledger/${ledgerEntryId}/invoice-pdf`
  );
}

/** Kết quả một lượt luồng tự động (phát hành → lấy số → email) cho một bút toán. */
export interface HqAutoInvoiceResult {
  entryId: string;
  step:
    | "locked"
    | "not-eligible"
    | "nothing"
    | "issued"
    | "number-pending"
    | "emailed"
    | "failed";
  invoiceNo: string | null;
  transactionId: string | null;
  emailedTo: string | null;
  error: string | null;
}

/** Nút "Thử lại" — chạy lại luồng tự động cho bút toán thu phí gói. */
export function retryHqAutoInvoice(ledgerEntryId: string) {
  return apiFetch<{ result: HqAutoInvoiceResult; entry: PlatformLedgerEntry }>(
    `/api/admin/finance/ledger/${ledgerEntryId}/auto-invoice`,
    { method: "POST" }
  );
}

/** Gửi (lại) email PDF hóa đơn cho khách; `to` ghi đè địa chỉ nhận. */
export function sendHqInvoiceEmail(ledgerEntryId: string, to?: string) {
  return apiFetch<{ result: HqAutoInvoiceResult; entry: PlatformLedgerEntry }>(
    `/api/admin/finance/ledger/${ledgerEntryId}/send-invoice-email`,
    { method: "POST", body: JSON.stringify({ to: to ?? "" }) }
  );
}

// ---------- Gói dịch vụ & Thuê bao (hq.finance; sửa bảng giá: chủ nền tảng) ----------

export type BillingCycle = "MONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "YEARLY";
export type PackagePaymentMethod = "BANK_TRANSFER" | "WALLET" | "GATEWAY" | "APPLE_IAP";
export type SubscriptionEffectiveStatus = "ACTIVE" | "EXPIRED" | "CANCELLED";

export interface ServicePlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  tier: number;
  /** Giá theo kỳ mua — 0 = không bán kỳ đó. */
  priceMonthly: number;
  priceQuarterly: number;
  priceSemiannual: number;
  priceYearly: number;
  /** Gói tính theo đơn: đơn giá VƯỢT ₫/đơn (Enterprise 70đ từ 18/12/2026). Gói bán bằng tư vấn: giá công bố, null = "Liên hệ". */
  pricePerOrder: number | null;
  /** Gói tính theo đơn tự phục vụ (11/11/2026); null = gói thường. */
  minOrdersPerMonth: number | null;
  maxChannels: number | null;
  maxOrdersPerMonth: number | null;
  maxStaff: number | null;
  /** Tính năng của gói: {"modules": "all"} = full, hoặc {"modules": ["dashboard","finance","warehouse"]}. */
  features: { modules?: "all" | string[] } | null;
  isActive: boolean;
  isDefault: boolean;
  /** Số ngày dùng thử cho tài khoản mới được gán gói này (0 = không dùng thử). */
  trialDays: number;
  createdAt: string;
  subscriberCount: number;
}

export interface PlatformSubscription {
  id: string;
  user: { id: string; email: string | null; fullName: string };
  plan: { id: string; code: string; name: string };
  /** Đơn phát sinh THÁNG NÀY của mọi gian thuộc khách (GĐ2 cưỡng chế trần). */
  ordersThisMonth: number;
  /** Trần đơn/tháng của gói — null = không giới hạn. */
  orderLimit: number | null;
  status: SubscriptionEffectiveStatus;
  /** Đang trong kỳ dùng thử (chưa từng trả tiền). */
  isTrial: boolean;
  currentPeriodStart: string;
  /** null = vô thời hạn. */
  currentPeriodEnd: string | null;
  daysLeft: number | null;
  createdAt: string;
}

export interface PlatformPackagePayment {
  id: string;
  /** OVERAGE = khoản trả phí vượt trần đơn (committedOrders = số đơn mua thêm), không gia hạn gói. */
  kind?: "PLAN" | "OVERAGE" | "PACK_HOURS";
  committedOrders?: number | null;
  /** kind PACK_HOURS: số giờ quay video đóng hàng đã mua bằng khoản này. */
  packHours?: number | null;
  planName: string;
  cycle: BillingCycle;
  amount: number;
  method: PackagePaymentMethod;
  periodEnd: string;
  occurredAt: string;
  note: string | null;
  confirmedByName: string;
  user: { id: string; email: string | null; fullName: string };
}

/** Yêu cầu mua/nâng gói khách gửi từ /settings/plan — chờ HQ liên hệ chốt.
 * listedPrice 0 = yêu cầu TƯ VẤN Enterprise (báo giá riêng). */
export interface PlatformUpgradeRequest {
  id: string;
  /** Gói khách chọn — điền sẵn dialog Ghi nhận thanh toán mở từ dòng yêu cầu. */
  planId: string;
  planName: string;
  cycle: BillingCycle;
  listedPrice: number;
  /** SĐT khách để lại lúc gửi — ưu tiên số này khi gọi lại. */
  contactPhone: string | null;
  createdAt: string;
  user: { id: string; email: string | null; fullName: string; phone: string | null };
}

export interface PlatformSubscriptionsResponse {
  summary: {
    active: number;
    trialing: number;
    expiringSoon: number;
    expired: number;
    revenueThisMonth: number;
    paymentsThisMonth: number;
  };
  total: number;
  page: number;
  pageSize: number;
  subscriptions: PlatformSubscription[];
  recentPayments: PlatformPackagePayment[];
  upgradeRequests: PlatformUpgradeRequest[];
}

// ---- HQ: phí vượt trần đơn (11/11/2026) ----
export interface PlatformOverageCharge {
  id: string;
  month: string;
  cycleStart?: string | null;
  cycleEnd?: string | null;
  planName: string;
  orderCap: number;
  ordersCounted: number;
  overOrders: number;
  unitPrice: number;
  amount: number;
  status: "OPEN" | "PAID" | "WAIVED";
  dueAt: string;
  overdue: boolean;
  paidAt: string | null;
  waivedAt: string | null;
  waivedByName: string | null;
  waivedNote: string | null;
  owner: { id: string; email: string | null; fullName: string; phone: string | null };
}

export function fetchPlatformOverageCharges() {
  return apiFetch<{ openCount: number; openAmount: number; charges: PlatformOverageCharge[] }>(
    "/api/admin/overage-charges"
  );
}

export function waivePlatformOverageCharge(id: string, note: string) {
  return apiFetch<{ ok: true }>(`/api/admin/overage-charges/${id}/waive`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function recordPlatformOveragePayment(
  id: string,
  data: { amount?: number; occurredAt?: string; note?: string }
) {
  return apiFetch<{ ok: true; paymentId: string }>(`/api/admin/overage-charges/${id}/record-payment`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** Tab "Mua gói" ở HQ Khách hàng: yêu cầu mua/tư vấn đang chờ + số đếm huy hiệu. */
export function fetchPlatformUpgradeRequests() {
  return apiFetch<{ pendingCount: number; requests: PlatformUpgradeRequest[] }>(
    "/api/admin/upgrade-requests"
  );
}

export function cancelPlatformUpgradeRequest(id: string) {
  return apiFetch<{ ok: true }>(`/api/admin/upgrade-requests/${id}/cancel`, {
    method: "POST",
  });
}

export function fetchPlatformPlans() {
  return apiFetch<{ plans: ServicePlan[] }>("/api/admin/plans");
}

export interface PlanInput {
  code?: string;
  name?: string;
  description?: string | null;
  tier?: number;
  priceMonthly?: number;
  priceQuarterly?: number;
  priceSemiannual?: number;
  priceYearly?: number;
  pricePerOrder?: number | null;
  minOrdersPerMonth?: number | null;
  maxChannels?: number | null;
  maxOrdersPerMonth?: number | null;
  maxStaff?: number | null;
  isActive?: boolean;
  isDefault?: boolean;
  trialDays?: number;
}

export function createPlatformPlan(data: PlanInput) {
  return apiFetch<{ plan: ServicePlan }>("/api/admin/plans", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updatePlatformPlan(id: string, data: PlanInput) {
  return apiFetch<{ plan: ServicePlan }>(`/api/admin/plans/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deletePlatformPlan(id: string) {
  return apiFetch<{ ok: true }>(`/api/admin/plans/${id}`, { method: "DELETE" });
}

export function fetchPlatformSubscriptions(params?: {
  filter?: "all" | "expiring" | "expired";
  q?: string;
  page?: number;
  pageSize?: number;
}) {
  const search = new URLSearchParams();
  if (params?.filter && params.filter !== "all") search.set("filter", params.filter);
  if (params?.q) search.set("q", params.q);
  if (params?.page) search.set("page", String(params.page));
  if (params?.pageSize) search.set("pageSize", String(params.pageSize));
  const suffix = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<PlatformSubscriptionsResponse>(`/api/admin/subscriptions${suffix}`);
}

/** HQ đổi gói thuê bao GIỮ NGUYÊN kỳ/hạn/cờ dùng thử — không sinh chứng từ. */
export function changeSubscriptionPlan(userId: string, data: { planId: string; note?: string }) {
  return apiFetch<{
    ok: true;
    subscription: {
      id: string;
      planId: string;
      planName: string;
      isTrial: boolean;
      currentPeriodEnd: string | null;
      status: string;
    };
  }>(`/api/admin/subscriptions/${userId}/change-plan`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function recordSubscriptionPayment(
  userId: string,
  data: {
    planId: string;
    cycle: BillingCycle;
    amount?: number;
    occurredAt?: string;
    note?: string;
    /** Khách vừa có khoản mua gói trong 48 giờ (lỗi 409 code RECENT_PAYMENT) mà HQ vẫn ghi. */
    confirmDuplicate?: boolean;
  }
) {
  return apiFetch<{
    payment: PlatformPackagePayment;
    subscription: { id: string; currentPeriodEnd: string | null; status: string };
  }>(`/api/admin/subscriptions/${userId}/payment`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ---------- Marketing & Giới thiệu (hq.marketing) ----------

export interface PlatformMarketingResponse {
  totalReferred: number;
  referred30d: number;
  activeReferrers: number;
  topReferrers: {
    userId: string;
    fullName: string;
    email: string | null;
    referralCode: string | null;
    referredCount: number;
    totalCommission: number;
  }[];
}

export function fetchPlatformMarketing() {
  return apiFetch<PlatformMarketingResponse>("/api/admin/marketing");
}

// ---------- Cộng tác viên đặc biệt (hq.marketing, 07/11/2026) ----------
// Mọi tài khoản vốn là CTV 10% vĩnh viễn; HQ chọn tài khoản đã đăng ký và đặt
// % riêng trong một khoảng thời gian. Hết hạn / gỡ → tự về mặc định.

export type ReferralPartnerStatus = "active" | "upcoming" | "expired";

export interface ReferralPartnerRow {
  userId: string;
  fullName: string;
  email: string | null;
  referralCode: string | null;
  commissionPercent: number;
  startsAt: string;
  endsAt: string | null;
  note: string | null;
  status: ReferralPartnerStatus;
  referredCount: number;
  totalCommission: number;
  walletBalance: number;
  updatedAt: string;
}

export interface ReferralPartnersResponse {
  defaultCommissionPercent: number;
  partners: ReferralPartnerRow[];
}

export interface ReferralPartnerCandidate {
  id: string;
  fullName: string;
  email: string | null;
  referralCode: string | null;
  createdAt: string;
  /** Đã có mức riêng thì là % hiện tại, chưa thì null. */
  currentPercent: number | null;
}

export function fetchReferralPartners() {
  return apiFetch<ReferralPartnersResponse>("/api/admin/marketing/partners");
}

export function searchReferralPartnerCandidates(q: string, signal?: AbortSignal) {
  return apiFetch<{ users: ReferralPartnerCandidate[] }>(
    `/api/admin/marketing/partners/search?q=${encodeURIComponent(q)}`,
    { signal }
  );
}

/** Đặt / sửa mức riêng. startsAt bỏ trống khi sửa = giữ mốc cũ; endsAt null = không thời hạn. */
export function upsertReferralPartner(
  userId: string,
  data: { commissionPercent: number; startsAt?: string | null; endsAt: string | null; note?: string | null }
) {
  return apiFetch<{ ok: true; partners: ReferralPartnerRow[] }>(
    `/api/admin/marketing/partners/${userId}`,
    { method: "PUT", body: JSON.stringify(data) }
  );
}

export function deleteReferralPartner(userId: string) {
  return apiFetch<{ ok: true; partners: ReferralPartnerRow[] }>(
    `/api/admin/marketing/partners/${userId}`,
    { method: "DELETE" }
  );
}

// ---------- Gói của tôi (GĐ2 cưỡng chế trần — phía KHÁCH, mọi vai trò) ----------

/** Trạng thái trần đơn tháng: ok → warn (≥80%) → over (≥100%, trong ân hạn)
 * → locked (vượt ân hạn — tầng giá trị gia tăng tạm khóa). */
export type OrderQuotaState = "ok" | "warn" | "over" | "locked";

export interface MyPlanInfo {
  id: string;
  code: string;
  name: string;
  tier: number;
  maxChannels: number | null;
  maxOrdersPerMonth: number | null;
  maxStaff: number | null;
  /** Gói TÍNH THEO ĐƠN (Enterprise tự phục vụ 11/11/2026): mức tối thiểu; null/vắng = gói thường. */
  minOrdersPerMonth?: number | null;
  /** Gói tính theo đơn: đơn giá phần vượt ₫/đơn. */
  pricePerOrder?: number | null;
  /** Đơn giá vượt ₫/đơn của gói (= giá 1 tháng ÷ trần đơn) — bày trên bảng giá; null/vắng = không có. */
  overageUnitPrice?: number | null;
}

export interface MyUpgradePlan extends MyPlanInfo {
  /** Mô tả ngắn HQ điền ("Cho shop nghìn đơn…") — hiện dưới tên gói ở bảng giá. */
  description?: string | null;
  priceMonthly: number;
  priceQuarterly: number;
  priceSemiannual: number;
  priceYearly: number;
}

/** Phiếu phí vượt trần đơn của một chu kỳ tháng của gói, đang chờ trả. */
export interface MyOverageCharge {
  id: string;
  /** "yyyy-MM" — chỉ còn để đọc; phiếu đời trước (theo tháng dương lịch) dùng nó làm tên. */
  month: string;
  /** Chu kỳ bị vượt [cycleStart, cycleEnd) — vắng mặt = backend bản cũ. */
  cycleStart?: string | null;
  cycleEnd?: string | null;
  overOrders: number;
  unitPrice: number;
  amount: number;
  /** Qua mốc này còn chưa trả thì tính năng nâng cao tạm khóa (= hết chu kỳ + 1 ngày). */
  dueAt: string;
  overdue: boolean;
}

export interface MySubscriptionResponse {
  /** Tài khoản điều hành nền tảng — FE ẩn banner/màn khóa. */
  exempt: boolean;
  /** false = khách cũ chưa được gán thuê bao → không giới hạn gì. */
  hasSubscription: boolean;
  plan: MyPlanInfo | null;
  /** Gói tính theo đơn: số đơn/tháng đã mua cho kỳ đang chạy (= trần đơn); null = gói thường. */
  committedOrders: number | null;
  subscription: {
    status: SubscriptionEffectiveStatus;
    isTrial: boolean;
    currentPeriodStart: string;
    currentPeriodEnd: string | null;
    daysLeft: number | null;
  } | null;
  usage: { channels: number; staff: number; ordersThisMonth: number };
  orders: {
    limit: number | null;
    /** Trần của gói. Khác `limit` chỉ khi chu kỳ đang chạy được tính theo trần gói cao hơn
     *  (đổi gói giữa chu kỳ). */
    planCap?: number | null;
    /** Chu kỳ tháng của gói đang đếm [cycleStart, cycleEnd) — tính từ ngày khách mua
     *  (29/11/2026). null/vắng = đang đếm theo tháng dương lịch (dùng thử / backend bản cũ). */
    cycleStart?: string | null;
    cycleEnd?: string | null;
    used: number;
    ratio: number | null;
    state: OrderQuotaState;
    /** Hết ân hạn (khóa) sau mốc này — null khi chưa chạm 100%. */
    graceDeadline: string | null;
    /**
     * `used` được đếm lúc nào (30/12/2026 — máy chủ có thể đếm theo lịch thay vì đếm ngay). null / vắng = số vừa đếm
     * ngay lúc trả lời (hoặc backend bản cũ) → không cần ghi giờ.
     */
    countedAt?: string | null;
    /** true = kỳ vừa bắt đầu, số đơn của kỳ này chưa đếm xong: `used` tạm là 0, vài chục giây nữa có số. */
    pending?: boolean;
  };
  /** graceDays: số ngày ân hạn của kỳ đang chạy (2; kỳ kết thúc trước 01/01/2027 còn 7). */
  expiry: { expired: boolean; lockDeadline: string | null; locked: boolean; graceDays?: number };
  locked: boolean;
  lockedReason: "ORDERS" | "EXPIRED" | "OVERAGE_UNPAID" | null;
  /**
   * PHÍ VƯỢT "tính thẳng" (11/11/2026): billable = kỳ đang chạy đã trả tiền → vượt không
   * khóa trong chu kỳ, chốt tiền khi chu kỳ kết thúc theo đơn giá của gói. Vắng mặt =
   * backend bản cũ.
   */
  overage?: {
    billable: boolean;
    unitPrice: number | null;
    estOverOrders: number;
    estAmount: number;
    /** Hạn trả: số giờ sau khi chu kỳ kết thúc (24). */
    graceHours?: number;
    /** Đơn thứ mấy trong chu kỳ thì tiền vượt bằng mức chênh lên gói trên. */
    breakEvenOrder: number | null;
    nextPlanName: string | null;
    openCharges: MyOverageCharge[];
  };
  /** Hạn trả phần vượt: số giờ sau khi chu kỳ kết thúc (anh chốt 29/11/2026: 1 ngày). */
  overageGraceHours?: number;
  /** Gói thường bắt đầu tính phí vượt từ tháng này ("yyyy-MM"); null/vắng = đã áp dụng. */
  overageStartMonth?: string | null;
  /** Các gói đang bán bậc cao hơn — nội dung bảng chọn của popup nâng gói. */
  upgradePlans: MyUpgradePlan[];
  /** STK nhận tiền (env backend) — null khi chưa cấu hình → FE mời liên hệ. */
  payment: { bankName: string; bankAccount: string; bankHolder: string } | null;
  /** Cổng thanh toán tự động (payOS) — null khi backend chưa đặt PAYOS_* → ẩn nút "Thanh toán ngay". */
  gateway: { provider: "PAYOS"; label: string } | null;
  /** Đơn cổng đang chờ (QR còn hạn) của chủ shop — mở lại được khi quay lại trang. */
  openCheckout: GatewayCheckout | null;
  /** Yêu cầu mua đang chờ HQ liên hệ — chỉ trả cho CHỦ SHOP, null với nhân viên. */
  pendingUpgradeRequest: {
    id: string;
    planId: string;
    planName: string;
    cycle: BillingCycle;
    listedPrice: number;
    createdAt: string;
  } | null;
  /** Số dư Ví Hubsell — chỉ trả cho CHỦ SHOP (null với nhân viên/chưa có ví). */
  walletBalance: number | null;
  /** SĐT hồ sơ chủ shop — điền sẵn ô "để lại SĐT" khi đăng ký mua/tư vấn. */
  contactPhone: string | null;
  /** Hồ sơ xuất hóa đơn của chủ shop (06/10) — null với nhân viên. Trống = khách lẻ theo tên tài khoản. */
  billingProfile: MyBillingProfile | null;
  /** Gói Enterprise "Liên hệ báo giá" — card hiện khi gói tồn tại (kể cả nháp).
   *  pricePerOrder: tự phục vụ = đơn giá VƯỢT ₫/đơn (70đ từ 18/12/2026, giá mua vẫn 65đ/đơn);
   *  bán bằng tư vấn = giá công bố chỉ để hiện; null = "Liên hệ". */
  enterprisePlan: {
    id: string;
    name: string;
    description: string | null;
    pricePerOrder: number | null;
    /** 11/11/2026: true = khách tự nhập số đơn (≥ minOrdersPerMonth) + tự thanh toán;
     *  4 giá dưới là giá Ở ĐÚNG mức tối thiểu, giá thật = làm tròn nghìn(giá × N ÷ mức). */
    selfServe: boolean;
    minOrdersPerMonth: number | null;
    maxChannels: number | null;
    maxStaff: number | null;
    priceMonthly: number;
    priceQuarterly: number;
    priceSemiannual: number;
    priceYearly: number;
  } | null;
}

export interface MyBillingProfile {
  name: string | null;
  taxCode: string | null;
  address: string | null;
  email: string | null;
  /** SĐT in trên hóa đơn (trống = SĐT tài khoản). */
  phone: string | null;
  /** Số định danh cá nhân/CCCD 12 số — khách lẻ muốn hóa đơn ghi định danh. */
  idNumber: string | null;
}

export function fetchMySubscription() {
  return apiFetch<MySubscriptionResponse>("/api/subscription/me");
}

/** Như fetchMySubscription nhưng xin máy chủ bỏ bộ đệm 60 giây của nó — trang Gói dịch vụ dùng sau khi xin đếm lại số đơn. */
export function fetchMySubscriptionFresh() {
  return apiFetch<MySubscriptionResponse>("/api/subscription/me?fresh=1");
}

/**
 * Xin máy chủ đếm lại số đơn của kỳ (khách mở trang Gói dịch vụ). Máy chủ chỉ ghi nhận rồi đếm ở nền; `requested` =
 * false khi vừa đếm xong chưa lâu, hoặc máy chủ đang đếm ngay trong từng lượt trả lời (không cần xin).
 */
export function requestPlanUsageRefresh() {
  return apiFetch<{ requested: boolean }>("/api/subscription/usage/refresh", { method: "POST" });
}

// Lịch sử thanh toán CỐ TÌNH không phơi phía khách (anh Trung bỏ 22/08 khuya:
// đừng nhắc khách họ đã mất tiền) — chứng từ chỉ xem ở HQ /admin/plans.

/** "Đăng ký mua" gói + kỳ (hoặc TƯ VẤN Enterprise — cycle bỏ trống) — tạo/cập
 * nhật yêu cầu kèm SĐT BẮT BUỘC để HQ gọi lại (mỗi khách một yêu cầu đang chờ;
 * gửi lại = đổi gói/kỳ). */
export function requestPlanUpgrade(params: {
  planId: string;
  cycle?: BillingCycle;
  contactPhone: string;
}) {
  return apiFetch<{ request: NonNullable<MySubscriptionResponse["pendingUpgradeRequest"]> }>(
    "/api/subscription/upgrade-request",
    { method: "POST", body: JSON.stringify(params) }
  );
}

/** Lưu hồ sơ xuất hóa đơn (chuỗi rỗng = xóa). Có MST thì tên + địa chỉ bắt buộc. */
export function updateMyBillingProfile(data: {
  name: string;
  taxCode: string;
  address: string;
  email: string;
  phone: string;
  idNumber: string;
}) {
  return apiFetch<{ billingProfile: MyBillingProfile }>("/api/subscription/billing-profile", {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function cancelMyPlanUpgradeRequest() {
  return apiFetch<{ ok: true }>("/api/subscription/upgrade-request", {
    method: "DELETE",
  });
}

// ---------- Thanh toán gói qua cổng payOS (09/09) ----------

export type GatewayCheckoutStatus = "PENDING" | "PAID" | "CANCELLED" | "EXPIRED" | "MISMATCH";

export interface GatewayCheckout {
  /** orderCode gửi sang cổng — chuỗi số (BigInt phía backend). */
  orderCode: string;
  status: GatewayCheckoutStatus;
  planId: string;
  planCode: string;
  planName: string;
  cycle: BillingCycle;
  /** Gói tính theo đơn: số đơn/tháng khách chọn; null = gói thường. */
  committedOrders: number | null;
  /** Đơn trả PHÍ VƯỢT của phiếu này (committedOrders khi đó = số đơn mua thêm); null = mua gói. */
  overageChargeId?: string | null;
  /** Đơn MUA GIỜ QUAY video đóng hàng: số giờ; null = mua gói / trả phí vượt. */
  packHours?: number | null;
  amount: number;
  /** Trang thanh toán hosted của payOS — dự phòng khi khách không quét được QR. */
  checkoutUrl: string | null;
  /** Chuỗi VietQR (EMV) — render bằng qrcode.react. */
  qrCode: string | null;
  /** Nội dung chuyển khoản khi khách chuyển tay. */
  transferContent: string;
  /** Tài khoản nhận tiền cổng cấp cho đơn này — bày kèm nút sao chép. */
  bank: { bin: string; name: string | null; accountNumber: string; accountName: string } | null;
  expiresAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

/** Tạo (hoặc dùng lại) link + QR thanh toán cho (gói, kỳ). */
export function createPlanCheckout(params: {
  planId: string;
  cycle: BillingCycle;
  /** Bắt buộc với gói tính theo đơn (Enterprise) — máy chủ tính giá từ số này. */
  committedOrders?: number;
}) {
  return apiFetch<{ checkout: GatewayCheckout }>("/api/subscription/checkout", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

/** Link + QR trả MỘT phiếu phí vượt — số tiền máy chủ lấy từ phiếu. */
export function createOverageCheckout(chargeId: string) {
  return apiFetch<{ checkout: GatewayCheckout }>(
    `/api/subscription/overage/${encodeURIComponent(chargeId)}/checkout`,
    { method: "POST" }
  );
}

/** Link + QR MUA GIỜ QUAY video đóng hàng — chỉ gửi số giờ, máy chủ tự tính tiền. */
export function createPackHoursCheckout(hours: number) {
  return apiFetch<{ checkout: GatewayCheckout }>("/api/pack-videos/hours/checkout", {
    method: "POST",
    body: JSON.stringify({ hours }),
  });
}

/** Trạng thái đơn — poll khi QR đang mở; backend tự hỏi payOS nếu webhook lạc. */
export function fetchPlanCheckout(orderCode: string) {
  return apiFetch<{ checkout: GatewayCheckout }>(
    `/api/subscription/checkout/${encodeURIComponent(orderCode)}`
  );
}

export function cancelPlanCheckout(orderCode: string) {
  return apiFetch<{ checkout: GatewayCheckout }>(
    `/api/subscription/checkout/${encodeURIComponent(orderCode)}/cancel`,
    { method: "POST" }
  );
}

// ---------- Báo cáo nhà đầu tư (GĐ6 — chỉ chủ nền tảng) ----------

export interface InvestorMonthPoint {
  month: string;
  label: string;
  /** Tăng trưởng so tháng trước (%) — null khi tháng trước = 0 (chưa so được). */
  momPct: number | null;
}

export interface InvestorReportResponse {
  generatedAt: string;
  signupsByMonth: (InvestorMonthPoint & { count: number })[];
  gmvByMonth: (InvestorMonthPoint & { gmv: number })[];
  funnel: {
    registered: number;
    connectedChannel: number;
    connectedPct: number;
    hasOrder: number;
    hasOrderPct: number;
  };
  /** Cohort 6 tháng: activePct[k] = % cohort còn có đơn sau k tháng (null = cohort rỗng). */
  retention: {
    month: string;
    label: string;
    size: number;
    activePct: (number | null)[];
  }[];
  viral: { totalReferred: number; pctOfSignups: number };
  burn: {
    byMonth: { month: string; label: string; in: number; out: number }[];
    avgMonthlyBurn: number;
  };
  activity: { mau30d: number; trackedSince: string };
  revenue: { mrr: number; arpu: number; note: string };
}

export function fetchInvestorReport() {
  return apiFetch<InvestorReportResponse>("/api/admin/investor-report");
}

// ---------- Nhật ký thao tác (chỉ chủ nền tảng) ----------

export interface PlatformAuditLogRow {
  id: string;
  actorName: string;
  action: string;
  targetLabel: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

export interface PlatformAuditLogsResponse {
  total: number;
  page: number;
  pageSize: number;
  logs: PlatformAuditLogRow[];
}

export function fetchPlatformAuditLogs(params?: { page?: number; pageSize?: number }) {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<PlatformAuditLogsResponse>(`/api/admin/audit-logs${suffix}`);
}

export type PlatformWebhookSource = "shopee" | "tiktok" | "misa";

/** Một dòng nhật ký webhook toàn hệ thống — trường khác nhau theo nguồn. */
export interface PlatformWebhookLogRow {
  id: string;
  status: "PENDING" | "PROCESSING" | "VERIFYING" | "SUCCESS" | "FAILED";
  attempts: number;
  lastError: string | null;
  processedAt: string | null;
  createdAt: string;
  // Shopee
  eventCode?: number;
  shopId?: string;
  orderSn?: string | null;
  // MISA
  eventType?: string;
  invoiceNo?: string | null;
  orderCode?: string | null;
}

export interface PlatformWebhookLogsResponse {
  source: PlatformWebhookSource;
  total: number;
  page: number;
  pageSize: number;
  logs: PlatformWebhookLogRow[];
}

// ---------- HQ Sức khỏe (docs/HQ-SUC-KHOE.md) ----------

export type HealthLevel = "ok" | "warn" | "crit";

export interface HealthSignal {
  key: string;
  label: string;
  value: string;
  level: HealthLevel;
  hint?: string;
}

export interface CapacityMilestoneDto {
  key: string;
  title: string;
  conditions: { metric: string; gte: number }[];
  upgrades: { what: string; usdPerMonth: number }[];
  checklist: string[];
  note?: string;
}

export interface HealthTimelineItem {
  milestone: CapacityMilestoneDto;
  reached: boolean;
  reachedAt: string | null;
  doneAt: string | null;
  doneBy: string | null;
  note: string | null;
  progress: { metric: string; label: string; current: number; target: number }[];
}

/** Số kho video đóng hàng (backend services/pack-video/storage-health.ts). MB / GB theo 10^6 / 10^9 byte. */
export interface PackStorageHealth {
  record: {
    at: string;
    ms: number;
    windowDays: number;
    stored: { count: number; mb: number; owners: number };
    held: { count: number; mb: number };
    overdue: { count: number; mb: number };
    pastCap: { count: number; mb: number };
    pending: number;
    uploaded7d: { count: number; mb: number };
    uploaded30d: number;
    deleted7d: { count: number; mb: number };
    revenue30dVnd: number;
    purchases30d: number;
    janitor: { shadow: boolean; deleted: number; wouldDelete: number; errors: number; staleFound: number; staleCleared: number } | null;
  } | null;
  ageHours: number | null;
  gate: "all" | "pilot" | "off";
  storedGb: number | null;
  estUsdPerMonth: number | null;
  estVndPerMonth: number | null;
  freeStorageGb: number;
}

export interface PlatformHealthResponse {
  metrics: {
    takenAt: string;
    growth: {
      ownersTotal: number;
      ownersActive30d: number;
      ownersNew7d: number;
      channelsActive: number;
      channelsByPlatform: Record<string, number>;
      channelsAds: number;
      /** Gian Shopee ACTIVE nối app Hubsell Ads — mẫu số quota Ads (19/10/2026); vắng ở ảnh chụp cũ. */
      channelsHubsellAds?: number;
      channelsDisconnected: number;
      /** Gian MỚI rớt trong 24h (28/09) — dấu hiệu token/ủy quyền; tổng ở trên chỉ để biết. */
      channelsDisconnected24h?: number;
      ordersTotal: number;
      ordersPerDay7d: number;
      ordersPeakDay30d: number;
      webhooksPerDay7d: number;
      /** Lúc worker chụp bốn số nặng (đơn/ngày, đỉnh, webhook/ngày, chủ shop có đơn); vắng = vừa tính. */
      heavyTakenAt?: string;
    };
    worker: {
      overdueFast15: number;
      overdueFast60: number;
      overduePulse: number;
      /** Gian đang lùi riêng vì 429 tầng shop (lát 2, 19/10/2026); vắng ở ảnh chụp cũ. */
      adsBackingOff?: number;
      lockedStale: number;
      webhookPending: number;
      webhookOldestMin: number | null;
      misaPending: number;
      stockPushPending: number;
      deliveryOverdue: number;
      breakersPaused: string[];
      /** Cầu dao đang đóng kèm lý do + mở lại lúc nào (16/10/2026); vắng ở ảnh chụp cũ. */
      breakersDetail?: Array<{ app: string; reason: string | null; pausedUntil: string; level: number; tripCount: number }>;
      breakerTrips24h: number;
      syncStalled: number;
      adsAuthDisconnected: number;
      /** Mốc nước quét đơn (15/10/2026). null = không đọc được; vắng ở ảnh chụp cũ. */
      watermark?: {
        channels: number;
        /** Gian ngủ đông, không tính trễ (16/10/2026); vắng ở ảnh chụp cũ. */
        hibernated?: number;
        withMark: number;
        catchingUp: number;
        lagOver60: number;
        lagOver6h: number;
        maxLagMin: number | null;
        maxLagShop: string | null;
      } | null;
    };
    infra: {
      dbSizeMb: number | null;
      /** WAL trên ổ (MB); vắng mặt ở ảnh chụp cũ. */
      walMb?: number | null;
      dbTopTables: { table: string; mb: number }[];
      /** Kho ảnh sản phẩm "Tạo mới" (lát C) — thiếu/null ở backend cũ. */
      productImages?: { count: number; mb: number; owners: number; orphans: number } | null;
      /** Kho video đóng hàng trên R2 — worker dọn ghi mỗi 6 giờ (26/11/2026); thiếu ở backend / ảnh chụp cũ. */
      packStorage?: PackStorageHealth | null;
      dbConnections: number | null;
      dbMaxConnections: number | null;
      ramMb: number;
      heapMb: number;
      heapLimitMb?: number | null;
      heapPct?: number | null;
      uptimeSec: number;
      role: string;
      nodeVersion: string;
      gitSha: string | null;
      plan: { webPlan: string; workerPlan: string; dbPlan: string; webRamMb: number; workerRamMb: number; dbSizeMb: number; dbMaxConnections: number; monthlyUsd: number };
      dbPct: number | null;
      ramPct: number;
      connPct: number | null;
    };
  };
  signals: HealthSignal[];
  suggestions: string[];
  timeline: {
    current: CapacityMilestoneDto;
    next: CapacityMilestoneDto | null;
    nextEta: { days: number | null; by: { metric: string; gte: number } | null } | null;
    trendsPerDay: Partial<Record<string, number | null>>;
    milestones: HealthTimelineItem[];
    /** Mốc QUOTA ADS Shopee Đ2/Đ3/Đ4 — chuỗi riêng theo gian Shopee nối Hubsell Ads (19/10/2026). */
    adsMilestones: HealthTimelineItem[];
    adsNext: CapacityMilestoneDto | null;
    adsNextEta: { days: number | null; by: { metric: string; gte: number } | null } | null;
  };
  trends: Record<"channels" | "owners" | "ordersPerDay" | "dbSizeMb" | "adsShops", { t: number; v: number }[]>;
}

export function fetchPlatformHealth() {
  return apiFetch<PlatformHealthResponse>("/api/admin/health");
}

/** HQ Sức khỏe — thẻ "Câu lệnh đọc đĩa nhiều nhất" (lát 4.0, 11/12/2026; backend services/db-statement-watch.ts). */
export type DbStatementRange = "last" | "peak" | "24h" | "7d";
export type DbStatementSort = "read" | "time";

export interface DbStatementRow {
  shape: string;
  sample: string;
  calls: number;
  readMb: number;
  readShare: number;
  mbPerCall: number;
  execSec: number;
  timeShare: number;
  avgMs: number;
  /** Số giờ dạng câu này lọt nhóm đầu trong khoảng. */
  hours: number;
}

export interface DbStatementReport {
  range: DbStatementRange;
  sort: DbStatementSort;
  from: string | null;
  to: string | null;
  hours: number;
  windowSec: number;
  totalReadMb: number;
  totalExecSec: number;
  totalCalls: number;
  peak: { bucketStart: string; readMb: number } | null;
  baselineAt: string | null;
  rows: DbStatementRow[];
}

export function fetchDbStatementReport(range: DbStatementRange, sort: DbStatementSort) {
  return apiFetch<DbStatementReport>(`/api/admin/health/db-statements?range=${range}&sort=${sort}`);
}

/** Thẻ "Bảng điểm tốc độ" ở HQ Sức khỏe (lát 0, 26/12/2026): số theo ngày giờ Việt Nam, mới nhất trước. */
export interface RequestScoreboardDay {
  /** YYYY-MM-DD. */
  day: string;
  requests: number;
  slowRequests: number;
  /** Lỗi không lấy được kết nối database (P2028 + P2024). */
  poolTimeouts: number;
  webhookRejected: number;
  /** Lỗi bất đồng bộ không ai bắt, giữ lại bởi lưới cấp tiến trình (lát S4). Máy chủ bản cũ không trả. Đích là 0. */
  unhandledRejections?: number;
  /** Số yêu cầu chậm của giờ đông nhất trong ngày. */
  peakHourSlow: number;
  /** Số giờ có số đo (dưới 24 = ngày chưa đủ). */
  hours: number;
}

/**
 * Một dòng của bảng "Theo sản phẩm" (lát S1, 27/12/2026 — docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): số của một nhóm lưu
 * lượng. Nhóm suy từ đường dẫn ở máy chủ (backend config/products.ts): hai sản phẩm + lõi chung, tin từ sàn, HQ.
 */
export interface RequestGroupRow {
  group: "hubsell" | "packing" | "core" | "webhook" | "hq";
  name: string;
  requests: number;
  slowRequests: number;
  /** Trả lời 5xx, không kể 503. */
  errors: number;
  /** 503 + 429. */
  busy: number;
  poolTimeouts: number;
  /** Tổng thời gian chạy của mọi yêu cầu, mili giây. */
  durationMs: number;
}

export interface RequestGroupReport {
  today: string;
  todayRows: RequestGroupRow[];
  /** Số ngày của `rangeRows`, tính cả hôm nay. */
  days: number;
  rangeRows: RequestGroupRow[];
  slowMs: number;
}

export interface RequestScoreboardReport {
  days: RequestScoreboardDay[];
  targets: { poolTimeoutsPerDay: number; slowPerPeakHour: number };
  slowMs: number;
  today: string;
  /** Máy chủ bản cũ không trả trường này. */
  byGroup?: RequestGroupReport;
}

export function fetchRequestScoreboard(days = 14) {
  return apiFetch<RequestScoreboardReport>(`/api/admin/health/scoreboard?days=${days}`);
}

export function markPlatformMilestone(key: string, done: boolean, note?: string) {
  return apiFetch<{ ok: true }>(`/api/admin/health/milestones/${encodeURIComponent(key)}/${done ? "done" : "undone"}`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function fetchPlatformWebhookLogs(params?: {
  source?: PlatformWebhookSource;
  status?: string;
  page?: number;
  pageSize?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.source) qs.set("source", params.source);
  if (params?.status) qs.set("status", params.status);
  if (params?.page) qs.set("page", String(params.page));
  if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<PlatformWebhookLogsResponse>(`/api/admin/webhook-logs${suffix}`);
}

// ============================================================
// TRỢ LÝ VẬN HÀNH (CSKH đa kênh) — /api/operations/*
// Shape do backend chuẩn hoá từ Shopee sellerchat/get_comment và Lazada IM/
// review; xem backend/src/routes/operations.ts. Gian nào lỗi (token hết hạn,
// chưa được cấp quyền module chat) nằm trong errors[] — UI ghi chú riêng.
// ============================================================

export type OpsChannelName = "SHOPEE" | "LAZADA";

export interface OpsChannelError {
  channelId: string;
  shopName: string;
  message: string;
}

export interface OpsConversationDTO {
  id: string;
  channelId: string;
  channelName: OpsChannelName;
  shopName: string;
  customer: string;
  lastMessage: string;
  unread: number;
  lastAt: number | null;
  /** Shopee: to_id người mua — bắt buộc kèm khi gửi tin. */
  buyerId: string | null;
  externalId: string;
}

export interface OpsMessageDTO {
  id: string;
  fromShop: boolean;
  text: string;
  at: number | null;
  itemId: string | null;
  /** Url ảnh nếu là tin kiểu image — render bong bóng ảnh thay text. */
  imageUrl: string | null;
}

export interface OpsReviewDTO {
  id: string;
  channelId: string;
  channelName: OpsChannelName;
  shopName: string;
  customer: string;
  rating: number;
  content: string;
  reply: string | null;
  productName: string;
  orderCode: string | null;
  createdAt: number | null;
  externalId: string;
  /** Hệ thống đã tự trả lời (worker chạy nền hằng ngày) — badge "AI Auto". */
  autoReplied?: boolean;
}

export interface OpsProductContextDTO {
  sku: string;
  name: string;
  imageUrl: string | null;
  material: string | null;
  care: string | null;
  /** Mô tả sản phẩm TỪ SÀN (Shopee get_item_base_info) — ngữ cảnh cho AI. */
  channelDescription: string | null;
  /** Thuộc tính seller khai TRÊN SÀN (Xuất xứ, kiểu dáng…) — đã tách Chất liệu. */
  channelAttributes: { name: string; value: string }[] | null;
  sizeChart:
    | { size: string; heightCm: [number, number]; weightKg: [number, number] }[]
    | null;
  physicalStock: number | null;
  channelStock: number | null;
  /** Tồn live TỪNG phân loại (model Shopee) — vẽ ma trận màu/size thật. */
  channelVariants: { name: string; stock: number | null }[] | null;
  channelName: ChannelName | null;
  variantName: string | null;
  linked: boolean;
  /** Link xem/đặt hàng trên sàn — nguồn cho nút "Gửi thẻ sản phẩm". */
  productUrl: string | null;
  /** Giá niêm yết (VND) — ưu tiên giá trên sàn, null khi chưa sync giá. */
  price: number | null;
  /** item_id phía sàn — nguồn gửi thẻ SP chuẩn Shopee (message_type item). */
  itemId: string | null;
}

/** Trạng thái từng gian sau một lượt quét inbox — kể cả gian thành công 0 hội thoại. */
export interface OpsChannelStat {
  channelId: string;
  shopName: string;
  channelName: string;
  count: number;
}

export function fetchOpsConversations() {
  return apiFetch<{
    conversations: OpsConversationDTO[];
    errors: OpsChannelError[];
    channelStats?: OpsChannelStat[];
    channelCount: number;
  }>("/api/operations/conversations");
}

export function fetchOpsMessages(params: {
  channelId: string;
  conversationId: string;
  buyerId?: string | null;
}) {
  const q = new URLSearchParams({
    channelId: params.channelId,
    conversationId: params.conversationId,
    ...(params.buyerId ? { buyerId: params.buyerId } : {}),
  });
  return apiFetch<{ messages: OpsMessageDTO[] }>(
    `/api/operations/conversations/messages?${q}`
  );
}

export function sendOpsMessage(body: {
  channelId: string;
  conversationId: string;
  buyerId?: string | null;
  text: string;
}) {
  return apiFetch<{ ok: boolean }>("/api/operations/conversations/send", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/**
 * Gửi ẢNH vào hội thoại (multipart — không dùng apiFetch vì apiFetch luôn gắn
 * Content-Type: application/json). Chỉ Shopee; backend upload lên file server
 * sàn rồi send_message kiểu image, trả về imageUrl do Shopee cấp để nối lạc
 * quan vào khung chat.
 */
export async function sendOpsImageMessage(params: {
  channelId: string;
  buyerId?: string | null;
  file: File;
}): Promise<{ ok: boolean; imageUrl: string }> {
  const token = getToken();
  const form = new FormData();
  form.append("image", params.file);
  form.append("channelId", params.channelId);
  if (params.buyerId) form.append("buyerId", params.buyerId);

  const res = await fetch(`${API_URL}/api/operations/conversations/send-image`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // body không phải JSON — giữ message mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.json();
}

/** Gửi THẺ SẢN PHẨM chuẩn sàn (Shopee message_type "item"). */
export function sendOpsItemMessage(body: {
  channelId: string;
  buyerId?: string | null;
  itemId: string;
}) {
  return apiFetch<{ ok: boolean }>("/api/operations/conversations/send-item", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchOpsReviews() {
  return apiFetch<{
    reviews: OpsReviewDTO[];
    errors: OpsChannelError[];
    channelCount: number;
  }>("/api/operations/reviews");
}

export function replyOpsReview(body: {
  channelId: string;
  reviewId: string;
  content: string;
}) {
  return apiFetch<{ ok: boolean }>("/api/operations/reviews/reply", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Bộ mẫu câu trả lời đánh giá theo mức sao "1".."5". */
export type ReviewReplyTemplatesDTO = Record<"1" | "2" | "3" | "4" | "5", string[]>;

/** Cấu hình tự trả lời đánh giá (worker chạy nền mỗi shop 1 lần/ngày). */
export interface ReviewAutoReplyConfigDTO {
  /** false = chưa từng lưu trên máy chủ. */
  saved: boolean;
  enabledStars: number[];
  templates: ReviewReplyTemplatesDTO;
  defaultTemplates: ReviewReplyTemplatesDTO;
  nextRunAt: string | null;
  /** Lượt kế đã tới hạn — chạy trong vài phút tới. */
  dueNow: boolean;
  lastRunAt: string | null;
  lastRunReplied: number;
  lastRunFailed: number;
  lastRunError: string | null;
}

export function fetchReviewAutoReplyConfig() {
  return apiFetch<ReviewAutoReplyConfigDTO>("/api/operations/review-auto/config");
}

export function saveReviewAutoReplyConfig(body: {
  enabledStars?: number[];
  templates?: ReviewReplyTemplatesDTO;
}) {
  return apiFetch<ReviewAutoReplyConfigDTO>("/api/operations/review-auto/config", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

/** Gợi ý AI Copilot THẬT (Claude API) — cùng hợp đồng với engine luật. */
export interface CopilotSuggestionDTO {
  text: string;
  intent: "SIZE_ADVICE" | "STOCK_CHECK" | "GENERAL";
}

/**
 * Sinh gợi ý trả lời khách bằng Claude API. Backend chưa cấu hình
 * ANTHROPIC_API_KEY sẽ trả 503 code NO_AI_KEY — caller bắt ApiError.status
 * === 503 để rơi về engine luật và ngưng gọi lại.
 */
export function fetchCopilotSuggestion(body: {
  context: string | null;
  customerMessage: string;
  channelLabel: string | null;
}) {
  return apiFetch<CopilotSuggestionDTO>("/api/operations/copilot-suggest", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchOpsProductContext(params: {
  query?: string;
  channelId?: string;
  itemId?: string;
}) {
  const q = new URLSearchParams();
  if (params.query) q.set("query", params.query);
  if (params.channelId) q.set("channelId", params.channelId);
  if (params.itemId) q.set("itemId", params.itemId);
  return apiFetch<{ found: boolean; product?: OpsProductContextDTO }>(
    `/api/operations/product-context?${q}`
  );
}

// ============================================================
// CỨU ĐƠN GIAO THẤT BẠI — tab "Giao không thành công" (Cấu hình kịch bản AI)
// Worker backend quét Shopee mỗi giờ; frontend chỉ đọc/ghi cấu hình + nhật ký.
// ============================================================

export interface DeliveryFailConfigDTO {
  alertEnabled: boolean;
  autoChatEnabled: boolean;
  /** Template hiệu lực — backend đã điền mặc định khi chủ shop để trống. */
  chatTemplate: string;
}

export function fetchDeliveryFailConfig() {
  return apiFetch<DeliveryFailConfigDTO>("/api/operations/delivery-fail/config");
}

export function saveDeliveryFailConfig(input: DeliveryFailConfigDTO) {
  return apiFetch<DeliveryFailConfigDTO>("/api/operations/delivery-fail/config", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export type DeliveryFailChatStatus = "NONE" | "SENT" | "FAILED" | "SKIPPED";

/** saved = chốt giao thành công không hoàn; lost = hủy/hoàn; pending = đang giao. */
export type DeliveryFailOutcome = "saved" | "lost" | "pending";

export interface DeliveryFailNoticeDTO {
  id: string;
  orderCode: string;
  customerName: string;
  shopName: string;
  channelName: ChannelName;
  shippingStatus: ShippingStatus;
  returnStatus: ReturnStatus;
  outcome: DeliveryFailOutcome;
  failCount: number;
  detectedAt: string;
  chatStatus: DeliveryFailChatStatus;
  chatError: string | null;
  sentMessage: string | null;
  sentAt: string | null;
}

/** Báo cáo Kết quả cứu đơn — tính trên TOÀN BỘ lịch sử cảnh báo của chủ shop. */
export interface DeliveryFailSummaryDTO {
  total: number;
  saved: number;
  lost: number;
  pending: number;
  /** Tổng giá trị các đơn cứu được (doanh thu giữ lại, số tham khảo). */
  savedRevenue: number;
  /** Số đơn cứu được MÀ đã nhắn khách qua chat sàn — phần Hubsell thực sự góp
   *  tay; còn lại là shipper tự giao lại thành công (không nhận vơ công). */
  savedMessaged: number;
  /** Phân bố số lượt giao hỏng thực tế của các đơn đã cảnh báo (đếm lại liên
   *  tục tới khi có kết quả); unknown = sàn không cho số lượt (Lazada). */
  failCounts: { one: number; two: number; threePlus: number; unknown: number };
}

export function fetchDeliveryFailLog() {
  return apiFetch<{
    notices: DeliveryFailNoticeDTO[];
    summary: DeliveryFailSummaryDTO;
  }>("/api/operations/delivery-fail/log");
}

// ============================================================
// MẠNG LƯỚI KOC & AFFILIATE — dữ liệu affiliate THẬT từ đối soát sàn
// (Order.affiliateFee: Shopee AMS escrow / Lazada Finance API). Chi tiết
// nguồn số xem backend/src/routes/koc.ts.
// ============================================================

/** Số liệu affiliate gộp của một phạm vi (gian hàng hoặc sàn). */
export interface KocAffiliateStats {
  orders: number;
  gmv: number;
  commission: number;
  refundedAmount: number;
  refundedOrders: number;
  netRevenue: number;
}

/** Một gian hàng trong /api/koc/summary — kèm trạng thái quyền access. */
export interface KocShopDTO {
  channelId: string;
  channelName: ChannelName;
  shopName: string;
  externalShopId: string | null;
  /** Liên kết còn hiệu lực (ACTIVE + có access token) — cờ, không lộ token. */
  connected: boolean;
  accessTokenExpireAt: string | null;
  lastSyncAt: string | null;
  affiliate: KocAffiliateStats & { actualPayout: number };
}

export interface KocPlatformDTO {
  channelName: ChannelName;
  shopCount: number;
  connectedCount: number;
  affiliate: KocAffiliateStats;
}

export interface KocSummaryDTO {
  days: number;
  since: string;
  platforms: KocPlatformDTO[];
  shops: KocShopDTO[];
  total: {
    orders: number;
    gmv: number;
    commission: number;
    refundedAmount: number;
    netRevenue: number;
  };
}

/** Tổng hợp affiliate thật theo sàn/gian — nhận bộ lọc chuẩn Sàn→Gian→Kỳ
 *  (yêu cầu 30/08: đồng bộ bộ lọc với Tài chính/Tổng quan). */
export function fetchKocSummary(params?: {
  channel?: ChannelFilterQuery;
  range?: DateRange;
  days?: number;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params?.range),
    ...channelFilterToQuery(params?.channel),
  });
  if (!params?.range) qs.set("days", String(params?.days ?? 30));
  return apiFetch<KocSummaryDTO>(`/api/koc/summary?${qs.toString()}`);
}

/** Một đơn affiliate thật (sàn đã trừ hoa hồng) trong /api/koc/orders. */
export interface KocAffiliateOrderDTO {
  id: string;
  orderCode: string;
  createdAt: string;
  channelName: ChannelName;
  shopName: string;
  gmv: number;
  commission: number;
  returnStatus: string;
  refundedAmount: number;
  isSettled: boolean;
  actualPayout: number;
}

export interface KocOrdersDTO {
  days: number;
  page: number;
  pageSize: number;
  total: number;
  orders: KocAffiliateOrderDTO[];
}

/** Danh sách đơn affiliate thật, phân trang. */
export function fetchKocAffiliateOrders(params: {
  days?: number;
  range?: DateRange;
  page?: number;
  pageSize?: number;
  channel?: ChannelFilterQuery;
}) {
  const q = new URLSearchParams({
    page: String(params.page ?? 1),
    pageSize: String(params.pageSize ?? 20),
    ...rangeToQuery(params.range),
    ...channelFilterToQuery(params.channel),
  });
  if (!params.range) q.set("days", String(params.days ?? 30));
  return apiFetch<KocOrdersDTO>(`/api/koc/orders?${q}`);
}

/** Một gian hàng trong channel-detail — kèm cờ đã uỷ quyền OAuth thật. */
export interface KocChannelShopDTO {
  channelId: string;
  shopName: string;
  externalShopId: string | null;
  connected: boolean;
  /** false = gian giả lập/chưa OAuth thật (TikTok đang chờ sandbox). */
  authorizedReal: boolean;
  accessTokenExpireAt: string | null;
  lastSyncAt: string | null;
  affiliate: {
    orders: number;
    gmv: number;
    commission: number;
    refundedAmount: number;
  };
}

/** Bức tranh affiliate thật của MỘT sàn — nguồn số cho 3 trang kênh KOC. */
export interface KocChannelDetailDTO {
  days: number;
  channelName: ChannelName;
  shops: KocChannelShopDTO[];
  totals: {
    orders: number;
    gmv: number;
    commission: number;
    refundedAmount: number;
    refundedOrders: number;
    netRevenue: number;
    /** Tổng GMV toàn sàn cùng kỳ (mọi đơn, không chỉ affiliate). */
    shopGmv: number;
    shopOrders: number;
    /** % GMV toàn sàn đến từ affiliate. */
    sharePct: number;
  };
  series: { date: string; gmv: number; commission: number; orders: number }[];
  topSkus: {
    channelSku: string;
    productName: string;
    quantity: number;
    gmv: number;
    /** Hoa hồng PHÂN BỔ theo tỷ trọng dòng — ước lượng, sàn chỉ trả cấp đơn. */
    commission: number;
  }[];
}

/** Chi tiết affiliate thật của một sàn trong `days` ngày gần nhất. */
export function fetchKocChannelDetail(
  channelName: "SHOPEE" | "LAZADA" | "TIKTOK",
  days = 30
) {
  return apiFetch<KocChannelDetailDTO>(
    `/api/koc/channel-detail?channelName=${channelName}&days=${days}`
  );
}

// ----- SỔ KOC (nhịp 1) — hồ sơ KOC + hàng mẫu + booking + import AMS -----

export type KocPartnerStatus = "ACTIVE" | "PAUSED" | "BLACKLISTED";
export type KocSampleStatus = "WAITING" | "POSTED" | "BURNED";
export type KocExpenseKind = "BOOKING" | "MCN_CONTRACT";
export type KocExpenseState = "PAID" | "PENDING";

/** Số dẫn xuất trong kỳ của một KOC — TÍNH Ở BACKEND (SSOT), FE chỉ render. */
export interface KocPartnerStats {
  orders: number;
  gmv: number;
  commission: number;
  refundedOrders: number;
  refundedAmount: number;
  refundRate: number;
  netRevenue: number;
  sampleCost: number;
  sampleCount: number;
  samplesWaiting: number;
  samplesOverdue: number;
  samplesBurned: number;
  bookingFee: number;
  totalCost: number;
  /** Σ lãi ròng thật các đơn (computePnlRow) − booking − tiền mẫu. */
  netProfit: number;
  roi: number;
  ratings: ("STAR" | "LOSS" | "HIGH_REFUND")[];
}

export interface KocPartnerRow {
  id: string;
  name: string;
  handle: string;
  platform: ChannelName;
  followers: number;
  contact: string;
  note: string;
  status: KocPartnerStatus;
  createdAt: string;
  stats: KocPartnerStats;
}

export interface KocPartnersResponse {
  days: number;
  partners: KocPartnerRow[];
  attributedOrders: number;
  /** Đơn affiliate sàn xác nhận nhưng CHƯA gán KOC — nhắc import file AMS. */
  unattributedOrders: number;
  /** Lần import file báo cáo chuyển đổi gần nhất — nhắc kỳ import kế tiếp. */
  lastImportAt: string | null;
}

export function fetchKocPartners(params?: {
  channel?: ChannelFilterQuery;
  range?: DateRange;
  days?: number;
}) {
  const qs = new URLSearchParams({
    ...rangeToQuery(params?.range),
    ...channelFilterToQuery(params?.channel),
  });
  if (!params?.range) qs.set("days", String(params?.days ?? 90));
  return apiFetch<KocPartnersResponse>(`/api/koc/partners?${qs.toString()}`);
}

// ----- Sản phẩm hiệu quả qua kênh affiliate -----

export interface KocTopProduct {
  /** Ảnh SKU — URL từ CDN sàn (ChannelProduct) hoặc kho vật lý; null = không có. */
  imageUrl: string | null;
  channelSku: string;
  productName: string;
  channelName: ChannelName;
  quantity: number;
  orders: number;
  refundedOrders: number;
  gmv: number;
  /** Phân bổ từ hoa hồng cấp đơn theo tỷ trọng dòng — ước lượng. */
  commission: number;
  refundedAmount: number;
  netRevenue: number;
  refundRate: number;
  /** Bình quân 1 sản phẩm bán ra qua affiliate mất bao nhiêu đ hoa hồng. */
  commissionPerUnit: number;
  /** % hoa hồng thực trên GMV của SKU. */
  commissionRate: number;
}

export function fetchKocTopProducts(params?: {
  channel?: ChannelFilterQuery;
  range?: DateRange;
  days?: number;
  page?: number;
  pageSize?: number;
}) {
  const qs = new URLSearchParams({
    page: String(params?.page ?? 1),
    pageSize: String(params?.pageSize ?? 10),
    ...rangeToQuery(params?.range),
    ...channelFilterToQuery(params?.channel),
  });
  if (!params?.range) qs.set("days", String(params?.days ?? 30));
  return apiFetch<{
    days: number;
    sampledOrders: number;
    total: number;
    page: number;
    pageSize: number;
    products: KocTopProduct[];
  }>(`/api/koc/top-products?${qs.toString()}`);
}

export function createKocPartner(data: {
  name: string;
  handle?: string;
  platform?: ChannelName;
  followers?: number;
  contact?: string;
  note?: string;
}) {
  return apiFetch<{ id: string }>(`/api/koc/partners`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateKocPartner(
  id: string,
  data: Partial<{
    name: string;
    handle: string;
    followers: number;
    contact: string;
    note: string;
    status: KocPartnerStatus;
  }>
) {
  return apiFetch<{ id: string }>(`/api/koc/partners/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export interface KocSampleRow {
  id: string;
  kocId: string;
  kocName: string;
  kocStatus: KocPartnerStatus;
  platform: ChannelName;
  sku: string;
  productName: string;
  qty: number;
  unitCost: number;
  cost: number;
  exportedAt: string;
  postDeadlineAt: string;
  status: KocSampleStatus;
  postedAt: string | null;
  contentUrl: string;
  deductedStock: boolean;
  note: string;
  /** WAITING + quá hạn lên bài — backend tính sẵn. */
  overdue: boolean;
}

export function fetchKocSamples(params?: { status?: string; overdue?: boolean }) {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.overdue) qs.set("overdue", "1");
  return apiFetch<{ samples: KocSampleRow[] }>(`/api/koc/samples?${qs.toString()}`);
}

export function createKocSample(data: {
  kocId: string;
  productId?: string;
  productName?: string;
  sku?: string;
  qty: number;
  unitCost?: number;
  deadlineDays?: number;
  deductStock?: boolean;
  note?: string;
}) {
  return apiFetch<{ id: string }>(`/api/koc/samples`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateKocSample(
  id: string,
  data: Partial<{
    status: KocSampleStatus;
    contentUrl: string;
    postDeadlineAt: string;
    note: string;
    /** Kèm status BURNED: đưa luôn KOC vào danh sách đen. */
    blacklist: boolean;
  }>
) {
  return apiFetch<{ id: string }>(`/api/koc/samples/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export interface KocExpenseRow {
  id: string;
  kocId: string | null;
  kocName: string;
  platform: ChannelName | null;
  contractCode: string;
  kind: KocExpenseKind;
  amount: number;
  dueDate: string | null;
  state: KocExpenseState;
  note: string;
  createdAt: string;
}

export function fetchKocExpenses() {
  return apiFetch<{ expenses: KocExpenseRow[] }>(`/api/koc/expenses`);
}

export function createKocExpense(data: {
  kocId?: string;
  displayName?: string;
  contractCode?: string;
  kind: KocExpenseKind;
  amount: number;
  dueDate?: string;
  state: KocExpenseState;
  note?: string;
}) {
  return apiFetch<{ id: string }>(`/api/koc/expenses`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateKocExpense(
  id: string,
  data: Partial<{
    amount: number;
    state: KocExpenseState;
    contractCode: string;
    note: string;
    dueDate: string;
  }>
) {
  return apiFetch<{ id: string }>(`/api/koc/expenses/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteKocExpense(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/koc/expenses/${id}`, { method: "DELETE" });
}

export interface AmsImportResult {
  totalRows: number;
  validRows: number;
  matched: number;
  unmatchedCount: number;
  unmatchedOrders: string[];
  partnersCreated: number;
  errors: { row: number; message: string }[];
  columns: { order: string; partner: string; commission: string | null };
}

/** Upload file "Báo cáo chuyển đổi" TTLK người bán — nguồn danh tính KOC theo
 *  đơn duy nhất hiện có. Đi FormData nên KHÔNG qua apiFetch (Content-Type). */
export async function importAmsReport(file: File): Promise<AmsImportResult> {
  const token = getToken();
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_URL}/api/koc/import-ams`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!res.ok) {
    let message = `Import thất bại (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // body không phải JSON — giữ thông điệp mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.json();
}

// ----- Affiliate Tiếp Thị & Ví Hubsell (referral của CHÍNH Hubsell) -----
//
// KHÁC hoàn toàn module KOC & Marketing phía trên (đo Net-ROI creator cho chủ
// shop): đây là chương trình Seller giới thiệu bạn bè dùng Hubsell, nhận 10%
// hoa hồng vĩnh viễn trên mọi lượt thanh toán vào Ví Hubsell.

export type WalletTxnType =
  | "COMMISSION"
  | "PACKAGE_RENEWAL"
  | "WITHDRAWAL"
  | "ADJUSTMENT";
export type WalletTxnStatus = "PENDING" | "COMPLETED" | "REJECTED";
export type WithdrawalRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface RenewalPackage {
  /** "<planId>:<BillingCycle>" — gửi nguyên cho /api/referral/renew. */
  id: string;
  name: string;
  price: number;
  planId: string;
  planName: string;
  tier: number;
  cycle: BillingCycle;
  months: number;
  maxOrdersPerMonth: number | null;
  maxChannels: number | null;
}

export interface ReferralSummary {
  referralCode: string;
  referralLink: string;
  /** % hoa hồng ĐANG hiệu lực của tôi (10 mặc định; CTV đặc biệt còn hạn thì mức riêng). */
  commissionPercent: number;
  defaultCommissionPercent: number;
  /** Mức riêng HQ đặt đang hiệu lực — null = đang hưởng mặc định. */
  partnerRate: { percent: number; endsAt: string | null } | null;
  stats: {
    referredCount: number;
    paidCount: number;
    totalCommission: number;
    balance: number;
  };
  packages: RenewalPackage[];
  minWithdrawal: number;
}

export interface ReferralFriend {
  id: string;
  fullName: string;
  email: string;
  registeredAt: string;
  paidCount: number;
  totalCommission: number;
}

export interface WalletTxn {
  id: string;
  type: WalletTxnType;
  /** CÓ DẤU: dương = cộng vào ví, âm = trừ khỏi ví. */
  amount: number;
  status: WalletTxnStatus;
  note: string | null;
  createdAt: string;
}

export interface WithdrawalRequestRow {
  id: string;
  amount: number;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  status: WithdrawalRequestStatus;
  reviewNote: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface ReferralHistory {
  referrals: ReferralFriend[];
  transactions: WalletTxn[];
  withdrawals: WithdrawalRequestRow[];
}

export function fetchReferralSummary() {
  return apiFetch<ReferralSummary>("/api/referral/summary");
}

export function fetchReferralHistory() {
  return apiFetch<ReferralHistory>("/api/referral/history");
}

/** Đặt lệnh rút ví về ngân hàng — tiền bị giữ ngay, chờ Hubsell duyệt tay. */
export function createWalletWithdrawalRequest(data: {
  amount: number;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
}) {
  return apiFetch<{ id: string; amount: number; status: string; message: string }>(
    "/api/referral/withdraw",
    { method: "POST", body: JSON.stringify(data) }
  );
}

/** Dùng số dư ví gia hạn gói (khung demo — chưa thương mại hóa). */
export function renewPackageWithWallet(packageId: string) {
  return apiFetch<{ ok: boolean; package: RenewalPackage; message: string }>(
    "/api/referral/renew",
    { method: "POST", body: JSON.stringify({ packageId }) }
  );
}

/** DEV ONLY — mô phỏng một người được giới thiệu thanh toán thành công. */
export function mockReferralPayment(payerEmail: string, amount: number) {
  return apiFetch<{ ok: boolean; commission: number }>(
    "/api/referral/mock/payment",
    { method: "POST", body: JSON.stringify({ payerEmail, amount }) }
  );
}

// ----- Trợ lý quảng cáo Shopee (GĐ1 dashboard + GĐ2 rule engine khuyến nghị) -----

/** Verdict của rule engine (null = campaign không chạy / Trợ lý tắt). */
export type ShopeeAssistantVerdict =
  | "spike"
  | "pause_now"
  | "grace"
  | "review"
  | "healthy"
  | "insufficient_data"
  | null;

/** Quyết định của chủ shop với một cảnh báo. */
export type ShopeeAssistantDecision = "" | "HANDLED" | "WATCHING" | "IGNORED";

export interface ShopeeAssistantInfo {
  verdict: ShopeeAssistantVerdict;
  reasons: string[];
  window: string | null;
  decision: ShopeeAssistantDecision;
  /** true = quyết định còn hiệu lực (verdict chưa đổi loại) → ẩn cảnh báo. */
  decisionActive: boolean;
}

export interface ShopeeAssistantConfig {
  enabled: boolean;
  floor: { minSpend7d: number; minClicks7d: number };
  hard: { enabled: boolean; zeroOrderSpend7d: number; breakevenFactor: number };
  review: { enabled: boolean; dangerFactor: number };
  spike: { enabled: boolean; dayMultiple: number; minTodaySpend: number };
  grace: { enabled: boolean; minOrders7d: number };
  /** Hạ mục tiêu theo biên lãi (08/10): lãi tối thiểu muốn giữ sau quảng cáo, đ / 100đ doanh thu. Vắng = backend cũ. */
  profit?: { minKeepPer100: number };
  /** GĐ3 — tự thực thi: off | dry_run (diễn tập ghi sổ) | live (gọi sàn thật). */
  autoExecute: {
    mode: "off" | "dry_run" | "live";
    /** Đợt B: campaign lỗ thì hạ ngân sách ngày trước, ngày sau vẫn lỗ mới tạm dừng (chỉ Shopee). */
    cutBudgetFirst: boolean;
  };
}

/** Một dòng SỔ HÀNH ĐỘNG của Trợ lý (GĐ3). */
export interface ShopeeAdsActionLogRow {
  id: string;
  /** id dòng AdsCampaign — nối với bảng điểm (kết luận máy đúng/sai sau đó). */
  adsCampaignId: string;
  campaignName: string;
  /** pause = tạm dừng; resume = bật lại (máy khi ROAS đạt, hoặc seller bấm trong Hubsell). */
  action: "pause" | "resume" | string;
  /** manual = seller bấm nút trong Hubsell (không qua luật); marketplace = thao tác
   *  trên Seller Center/sàn tự làm, Hubsell chỉ ghi nhận khi đồng bộ (không can thiệp). */
  mode: "dry_run" | "live" | "manual" | "marketplace";
  verdict: string;
  reasons: string[];
  /** OVERRIDDEN = seller đã bật lại trên Seller Center sau khi Hubsell dừng (ván mới);
   *  OBSERVED = dòng ghi nhận thao tác trên sàn; DEFERRED = sàn báo gọi quá nhịp,
   *  lệnh chưa gửi được, lượt kiểm tra kế tiếp tự thử lại. */
  status: "PLANNED" | "PENDING" | "SUCCESS" | "FAILED" | "DEFERRED" | "OVERRIDDEN" | "OBSERVED";
  /** Nguyên văn mã + lời của sàn (giữ để tra khiếu nại). */
  error: string | null;
  /** Câu tiếng Việt của `error` cho người đọc (08/12). Máy chủ bản cũ chưa trả → dùng `error`. */
  errorText?: string | null;
  createdAt: string;
}

/** Seller TẠM DỪNG ngay từ Hubsell một campaign đang chạy (lệnh thật lên sàn, FE hỏi xác nhận trước). */
export function pauseShopeeAdsCampaign(
  campaignRowId: string,
  platform: "shopee" | "lazada" = "shopee"
) {
  return apiFetch<{ message: string; status: string }>(
    `/api/quang-cao/${platform}/campaigns/${campaignRowId}/pause`,
    { method: "POST" }
  );
}

/** Seller bật lại NGAY từ Hubsell một campaign đã tạm dừng (Trợ lý hoặc người dừng; lệnh thật lên sàn). */
export function resumeShopeeAdsCampaign(
  campaignRowId: string,
  platform: "shopee" | "lazada" = "shopee"
) {
  return apiFetch<{ message: string; status: string }>(
    `/api/quang-cao/${platform}/campaigns/${campaignRowId}/resume`,
    { method: "POST" }
  );
}

/** Đợt B: chủ shop trả lại ngân sách gốc cho campaign Trợ lý đã hạ (lệnh thật lên sàn, chỉ Shopee). */
export function restoreShopeeAdsBudget(
  campaignRowId: string,
  platform: "shopee" | "lazada" = "shopee"
) {
  return apiFetch<{ message: string; budget: number | null }>(
    `/api/quang-cao/${platform}/campaigns/${campaignRowId}/restore-budget`,
    { method: "POST" }
  );
}

/** Đợt A: chủ shop nâng mục tiêu ROAS của campaign đấu thầu tự động (lệnh thật lên sàn, chỉ Shopee). */
export function setShopeeAdsRoasTarget(
  campaignRowId: string,
  roasTarget: number,
  platform: "shopee" | "lazada" = "shopee"
) {
  return apiFetch<{ message: string; roasTarget: number }>(
    `/api/quang-cao/${platform}/campaigns/${campaignRowId}/roas-target`,
    { method: "POST", body: JSON.stringify({ roasTarget }) }
  );
}

// ---------- ĐỢT D (17/09/2026): GỢI Ý CHẠY ADS theo sản phẩm ----------

export type AdsRecommendTier = "run_now" | "test_small" | "not_yet" | "running";

export interface AdsRecommendGate {
  key: "margin" | "feasible" | "stock" | "allowed" | "social";
  ok: boolean;
  text: string;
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
  safeRoas: number | null;
  /** ROAS thị trường của sàn ÷ hòa vốn của SP. */
  headroom: number | null;
  organicCvr: number | null;
  daysOfCover: number | null;
  orders30d: number;
  revenue30d: number;
  units30d: number;
  stockAvailable: number | null;
  headline: string;
  gates: AdsRecommendGate[];
  factors: AdsRecommendFactor[];
  proposal: AdsRecommendProposal | null;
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

export interface AdsRecommendationsResponse {
  rows: AdsRecommendationRow[];
  counts: Record<AdsRecommendTier, number>;
  signalsSyncedAt: string | null;
  /** Số SP đang bán bị loại chỉ vì thiếu giá vốn. */
  missingCostCount?: number;
  safeRoasFactor: number;
}

export function fetchAdsRecommendations(channelId: string, platform: "shopee" | "lazada" = "shopee") {
  return apiFetch<AdsRecommendationsResponse>(
    `/api/quang-cao/${platform}/recommendations?channelId=${encodeURIComponent(channelId)}`
  );
}

/** Nút "Cập nhật số của sàn": chạy lượt nền tín hiệu thị trường ở backend, trả ngay. */
export function syncAdsRecommendationSignals(channelId: string) {
  return apiFetch<{ started: boolean; running: boolean }>(`/api/quang-cao/shopee/recommendations/sync`, {
    method: "POST",
    body: JSON.stringify({ channelId }),
  });
}

/** Lấy số của sàn cho MỘT sản phẩm (3 call) rồi trả lại cả bảng gợi ý đã chấm lại. */
export function refreshAdsRecommendationItem(channelId: string, itemId: string, safeRoas: number | null) {
  return apiFetch<AdsRecommendationsResponse>(`/api/quang-cao/shopee/recommendations/refresh-item`, {
    method: "POST",
    body: JSON.stringify({ channelId, itemId, safeRoas }),
  });
}

/** Tạo chiến dịch 1 SP từ gợi ý — lệnh thật lên sàn (chỉ Shopee). */
export function createAdsCampaignFromRecommendation(input: {
  channelId: string;
  itemId: string;
  roasTarget: number;
  dailyBudget: number;
  snapshot: Record<string, unknown>;
}) {
  return apiFetch<{ message: string; campaignId: string }>(
    `/api/quang-cao/shopee/recommendations/create`,
    { method: "POST", body: JSON.stringify(input) }
  );
}

/** Một lần máy ĐỊNH tạm dừng (diễn tập) + kết quả những ngày sau đó. */
export interface AdsScorecardRow {
  campaignRowId: string;
  campaignId: string;
  name: string;
  at: string;
  reasons: string[];
  spendAfter: number;
  gmvAfter: number;
  ordersAfter: number;
  roasAfter: number | null;
  breakevenRoas: number | null;
  /** right = vẫn lỗ (máy đúng); wrong = sau đó ROAS đạt (máy sai, chạy thật sẽ tự bật lại); pending = chưa đủ số. */
  outcome: "right" | "wrong" | "pending";
}

/** BẢNG ĐIỂM Trợ lý quảng cáo (bước 6, 14/09): máy phán đúng/sai trên số của chính shop. */
export interface AdsAssistantScorecard {
  mode: "off" | "dry_run" | "live";
  days: number;
  planned: {
    count: number;
    right: number;
    wrong: number;
    pending: number;
    /** Tiền các campaign máy phán đúng đã tiêu tiếp sau ngày phán — lẽ ra tiết kiệm được. */
    savingsIfLive: number;
    rows: AdsScorecardRow[];
  };
  live: { paused: number; resumed: number; resumedByOwner: number; failed: number; overridden: number };
}

export function fetchAdsAssistantScorecard(
  channelId: string,
  range: DateRange,
  platform: "shopee" | "lazada" = "shopee"
) {
  const q = new URLSearchParams({ channelId, ...rangeToQuery(range) });
  return apiFetch<AdsAssistantScorecard>(
    `/api/quang-cao/${platform}/assistant-scorecard?${q.toString()}`
  );
}

export function fetchShopeeAdsActionLog(
  channelId: string,
  limit = 50,
  platform: "shopee" | "lazada" = "shopee"
) {
  return apiFetch<{ logs: ShopeeAdsActionLogRow[] }>(
    `/api/quang-cao/${platform}/action-log?channelId=${encodeURIComponent(channelId)}&limit=${limit}`
  );
}

// ----- Soi sống chiến dịch Lazada: từng SP (adgroup) + từng từ khóa -----
// Đặc sản Lazada — Shopee không có API hiệu suất keyword. Lấy thẳng từ sàn lúc
// mở modal, kèm ROAS hòa vốn của chính SP để chỉ mặt chỗ đốt tiền.

export interface LazadaAdgroupLiveRow {
  adgroupId: string;
  name: string;
  itemId: string;
  bidPrice: number;
  adSwitchOn: boolean;
  spend: number;
  clicks: number;
  impressions: number;
  storeOrders: number;
  storeRevenue: number;
  roas: number | null;
  breakevenRoas: number | null;
  lossBeforeAds: boolean;
}

export interface LazadaKeywordLiveRow {
  keyword: string;
  adgroupName: string;
  maxBid: number;
  cpc: number;
  spend: number;
  clicks: number;
  impressions: number;
  storeOrders: number;
  storeRevenue: number;
  roas: number | null;
  breakevenRoas: number | null;
}

export interface LazadaCampaignLiveDetail {
  /** Khoảng ngày sàn đã hỏi ("yyyy-mm-dd"). */
  from: string;
  to: string;
  days: number;
  adgroups: LazadaAdgroupLiveRow[];
  keywords: LazadaKeywordLiveRow[];
}

export function fetchLazadaCampaignLiveDetail(
  campaignRowId: string,
  range: DateRange
) {
  const q = new URLSearchParams(rangeToQuery(range));
  return apiFetch<LazadaCampaignLiveDetail>(
    `/api/quang-cao/lazada/campaigns/${campaignRowId}/live-detail?${q.toString()}`
  );
}

/** Một sản phẩm trong bảng ROAS hòa vốn — tra cứu trước khi tạo campaign. */
export interface ShopeeProductBreakevenRow {
  itemId: string;
  productName: string;
  skuCount: number;
  /** SKU TỔNG cấp sản phẩm (item_sku Shopee) — null nếu người bán không đặt. */
  itemSku: string | null;
  /** SKU phân loại người bán tự đặt (đã lọc khóa tổng hợp SPE-…) — tìm kiếm/tooltip. */
  sellerSkus: string[];
  /** Số đơn P&L 30 ngày CÓ GIÁ VỐN khớp SKU của sản phẩm (cỡ mẫu của biên lãi). */
  orders: number;
  revenue: number;
  margin: number | null;
  breakevenRoas: number | null;
  lossBeforeAds: boolean;
  /** % doanh thu 30 ngày có giá vốn; null = chưa có đơn. */
  costCoveragePct: number | null;
  /** Độ phủ dưới ngưỡng → chưa kết luận hòa vốn (đơn thiếu giá vốn đã bị loại). */
  lowCostCoverage: boolean;
  /** Số đơn thiếu giá vốn đã bị loại khỏi biên lãi của sản phẩm. */
  missingCostOrders: number;
  /** Số đơn có giá vốn quà cao hơn doanh thu đơn đã bị loại khỏi biên lãi của sản phẩm. */
  suspectGiftOrders?: number;
  runningAds: boolean;
  /** Đợt A: mục tiêu ROAS thấp nhất đang đặt trên campaign chạy có SP này. */
  roasTargetCheck: RoasTargetCheck | null;
}

export interface ShopeeProductBreakevenResponse {
  rows: ShopeeProductBreakevenRow[];
  shop: {
    margin: number | null;
    breakevenRoas: number | null;
    pnlOrders: number;
    missingCostOrders: number;
    costCoveragePct: number | null;
  };
  /** Ngưỡng % doanh thu có giá vốn để tin biên lãi (90). */
  minCoveragePct: number;
  /** Hệ số vùng an toàn (Q2 dangerFactor) — gợi ý ROAS mục tiêu = hòa vốn × hệ số. */
  safeRoasFactor: number;
  marginWindowDays: number;
}

export function fetchShopeeProductBreakeven(
  channelId: string,
  platform: "shopee" | "lazada" = "shopee"
) {
  return apiFetch<ShopeeProductBreakevenResponse>(
    `/api/quang-cao/${platform}/product-breakeven?channelId=${encodeURIComponent(channelId)}`
  );
}

export interface ShopeeAssistantSummary {
  config: ShopeeAssistantConfig;
  counts: { spike: number; pauseNow: number; grace: number; review: number };
  /** spike + pauseNow + review chưa được quyết — số trên banner. */
  needsAction: number;
  /** Đợt A: số campaign đang chạy đặt mục tiêu ROAS dưới hòa vốn. */
  targetBelowCount?: number;
  /** Đợt E: số campaign đang lãi nhưng bị ngân sách chặn / mục tiêu bó phân phối. */
  deliveryCount?: number;
}

/** Đợt E (24/09): campaign đang lãi nhưng bị chặn phân phối — Hubsell chỉ gợi ý,
 *  chủ shop sửa trên Seller Center. Số tính trên 7 ngày trọn, bỏ hôm nay. */
export interface DeliveryCheck {
  /** target_hold (08/10): nấc hạ gần nhất không ra thêm lãi → giữ mục tiêu. */
  status: "budget_capped" | "target_binding" | "target_hold";
  roas: number;
  breakevenRoas: number;
  /** Không nên hạ mục tiêu xuống dưới mốc này = max(hòa vốn × hệ số an toàn, sàn giữ lãi mong muốn). */
  safeTarget: number;
  /** Lãi mong muốn (đ/100đ) đã dùng để tính safeTarget. Vắng = backend cũ. */
  minKeepPer100?: number;
  /** Lãi / 100đ doanh thu nếu ROAS về đúng nextTarget. Vắng = backend cũ. */
  keepAtNextTarget?: number | null;
  /** target_hold: lãi tuyệt đối 2 ngày trọn trước / sau nấc hạ gần nhất. */
  stepCheck?: { changedOn: string; before: number; after: number; days: number; flat: boolean } | null;
  budget: number;
  avgDailySpend: number;
  budgetUsedPct: number | null;
  roasTarget: number | null;
  /** target_binding: mục tiêu nên hạ xuống ở nấc này (mỗi nấc 10%, không thủng safeTarget). */
  nextTarget?: number | null;
  fullDays: number;
}

export interface RoasTargetCheck {
  status: "below" | "tight" | "ok";
  target: number;
  breakevenRoas: number;
  /** Mục tiêu nên đặt = hòa vốn × hệ số an toàn, làm tròn lên 0,1. */
  safeTarget: number;
}

/** adType của Chiến dịch Nhóm nhiều SP (docs ADS-SHOPEE-KHAI-THAC-API mục 15) — khớp ADS_AD_TYPE_GROUP backend. */
export const SHOPEE_AD_TYPE_GROUP = "group";

export interface ShopeeAdsCampaignRow {
  assistant: ShopeeAssistantInfo;
  id: string;
  campaignId: string;
  name: string;
  adType: string; // auto | manual | group (Nhóm nhiều SP, nhập id)
  status: string; // ongoing | scheduled | ended | paused | deleted | closed
  placement: string; // search | discovery | all
  biddingMethod: string;
  budget: number; // 0 = không giới hạn
  roasTarget: number | null;
  startTime: string | null;
  endTime: string | null;
  itemCount: number;
  spend: number;
  impression: number;
  clicks: number;
  broadOrder: number;
  broadGmv: number;
  directOrder: number;
  directGmv: number;
  /** Số SẢN PHẨM đã bán (Shopee broad_order_amount) — khớp cột "Sản phẩm đã bán" Seller Center; Lazada 0. */
  broadOrderAmount: number;
  roasBroad: number | null;
  roasDirect: number | null;
  /** Biên lãi ròng (chưa trừ ads) của SKU trong campaign — nền của ROAS hòa vốn. */
  margin: number | null;
  /** Nguồn biên lãi: "campaign" = đủ đơn của chính SKU; "shop" = rơi về toàn shop. */
  marginSource: "campaign" | "shop" | null;
  marginOrders: number;
  breakevenRoas: number | null;
  /**
   * Lát 4 (18/10/2026): tự kiểm một chiều — Hubsell thấy ít hơn 75% doanh thu sàn gán trực tiếp cho sản phẩm của chiến dịch →
   * hòa vốn CHƯA TIN ĐƯỢC: backend đã xóa margin/breakevenRoas, đây là lý do để hiện. null = ổn.
   */
  breakevenProblem: string | null;
  /** Số tự kiểm (null = chiến dịch chưa có số sàn trong 30 ngày). */
  check: { revenuePlaced: number; platformDirectGmv: number; from: string; to: string } | null;
  /** Đợt A: mục tiêu ROAS seller đặt trên sàn so với hòa vốn. null = không đặt
   *  (đấu thầu thủ công) hoặc chưa có hòa vốn. below = đang lỗ theo thiết kế. */
  roasTargetCheck: RoasTargetCheck | null;
  /** 08/12: lý do KHÔNG gửi được lệnh đổi mục tiêu ROAS (chiến dịch tạm dừng / đã kết thúc) —
   *  nút "Nâng lên" mờ và hiện câu này. null / thiếu (máy chủ bản cũ) = gửi được. */
  roasTargetWriteBlock?: string | null;
  /** Đợt E: đang lãi nhưng bị ngân sách chặn / mục tiêu bó (null = không có gì để nới). */
  delivery?: DeliveryCheck | null;
  /** Lãi/lỗ ước tính trong kỳ = GMV broad × biên lãi − chi phí ads (cùng rổ đơn với ROAS). */
  estProfit: number | null;
  lossBeforeAds: boolean;
  /** Khác null = chính Trợ lý Hubsell đã tạm dừng campaign này (chưa ai bật lại):
   *  nhãn "Hubsell tạm dừng" + nút Bật lại. null = đang chạy, hoặc người/sàn tắt. */
  hubsellPause: { at: string; window: string; reasons: string[] } | null;
  /** Đợt B: Trợ lý đã hạ ngân sách ngày (before = số gốc, 0 = không giới hạn; cut = mức đã đặt) —
   *  null = không hạ / người đã tự đổi trên sàn / đã trả lại. */
  hubsellBudgetCut?: { at: string; before: number; cut: number } | null;
  /** Đợt C: từ khóa + vị trí Khám phá campaign đấu thầu thủ công (đọc từ sàn mỗi xung, CHỈ cấu hình —
   *  Shopee không cấp hiệu suất từng từ khóa qua API). null = auto bidding / Lazada / chưa có. */
  keywords?: ShopeeCampaignKeywords | null;
}

export interface ShopeeSelectedKeyword {
  keyword: string;
  /** exact | broad */
  matchType: string;
  bid: number;
  /** normal | reserved | deleted | blacklist */
  status: string;
}

export interface ShopeeCampaignKeywords {
  enhancedCpc: boolean;
  selected: ShopeeSelectedKeyword[];
  discovery: { location: string; active: boolean; bid: number }[];
}

/** Một từ khóa Shopee gợi ý cho SP của campaign, đã đối chiếu với từ khóa đang chọn. */
export interface ShopeeKeywordSuggestionRow {
  keyword: string;
  qualityScore: number | null;
  searchVolume: number | null;
  suggestedBid: number | null;
  /** Từ khóa này đã có trong campaign (status normal/reserved). */
  inCampaign: boolean;
  /** Bid đang đặt trong campaign (khi inCampaign). */
  currentBid: number | null;
  /** currentBid cao hơn suggestedBid quá hệ số cho phép — đang trả giá hớ. */
  overpaid: boolean;
}

export interface ShopeeKeywordSuggestionsResponse {
  itemId: string;
  /** Lấy từ cache 24h hay vừa hỏi sàn. */
  fromCache: boolean;
  syncedAt: string | null;
  /** input_keyword đã dùng khi sàn trả rỗng lần đầu ("" = không cần). */
  inputKeyword: string;
  /** Hệ số "trả giá hớ" (bid đang đặt > gợi ý × hệ số) — mặc định tự đặt, docs ghi rõ. */
  overpayFactor: number;
  rows: ShopeeKeywordSuggestionRow[];
  /** Từ khóa đang chọn trong campaign mà Shopee KHÔNG gợi ý (không có số để so). */
  selectedWithoutSuggestion: ShopeeSelectedKeyword[];
}

export function fetchShopeeKeywordSuggestions(campaignRowId: string) {
  return apiFetch<ShopeeKeywordSuggestionsResponse>(
    `/api/quang-cao/shopee/campaigns/${campaignRowId}/keyword-suggestions`
  );
}

export interface ShopeeAdsSummary {
  spend: number;
  broadOrder: number;
  broadGmv: number;
  directOrder: number;
  directGmv: number;
  /** Tổng SP đã bán (Shopee) trong khoảng đang xem. */
  broadOrderAmount: number;
  estProfit: number;
  roasBroad: number | null;
  roasDirect: number | null;
  /** Tổng chi ads toàn shop từ bảng AdSpend (đối chiếu — gồm cả ads ngoài campaign SP). */
  adSpendTotal: number;
  shopMargin: number | null;
  shopBreakevenRoas: number | null;
  marginWindowDays: number;
  pnlOrders: number;
  missingCostOrders: number;
  /** Số đơn có giá vốn quà cao hơn doanh thu đơn đã bị loại khỏi biên lãi. */
  suspectGiftOrders?: number;
  /** % doanh thu có giá vốn trong mẫu biên lãi; đơn thiếu đã bị loại. */
  costCoveragePct: number | null;
}

export interface ShopeeAdsDashboard {
  channels: { id: string; shopName: string; externalShopId: string | null }[];
  selectedChannelId: string | null;
  /** Khoảng ngày sàn đang xem ("yyyy-mm-dd") sau khi backend chuẩn hóa. */
  from: string;
  to: string;
  /** Số ngày trong khoảng (cả hai đầu) — tính chi tiêu trung bình/ngày. */
  days: number;
  /** true = khoảng chọn dài hơn trần rangeMaxDays, ngày đầu đã bị kéo lên. */
  rangeClamped: boolean;
  rangeMaxDays: number;
  /** Ngày sớm nhất gian có số hiệu suất ("yyyy-mm-dd") — null khi chưa có dòng nào. */
  perfSince: string | null;
  /** GMS = GMV Max cấp shop (24/09): null = chưa hỏi sàn / Lazada. Chi tiêu GMS KHÔNG nằm trong bảng
   *  chiến dịch sản phẩm — chỉ có trong tổng chi cấp shop; sàn không có số theo ngày, chỉ theo cửa sổ. */
  /** Ví ads đọc từ DB — xung ads ghi mỗi 30 phút (syncedAt = lần đọc gần nhất). Chỉ Shopee có số dư. */
  wallet: { balance: number; syncedAt?: string | null; autoTopUp?: boolean | null } | null;
  /** Lazada: true = sàn báo ví ads HẾT TIỀN trên campaign đang bật (cờ adAccountBalanceStatus) — quảng cáo đang ngừng hiển thị. */
  walletEmpty?: boolean;
  /** Liên kết app Hubsell Ads của gian đang chọn — null với Lazada / không có gian. */
  adsApp: HubsellAdsLinkStatus | null;
  assistant: ShopeeAssistantSummary | null;
  summary: ShopeeAdsSummary | null;
  campaigns: ShopeeAdsCampaignRow[];
  /** Số chiến dịch đã kết thúc, không có số trong khoảng đang xem nên không có trong `campaigns`. Vắng = backend cũ. */
  hiddenEndedCount?: number;
  series: { date: string; spend: number; broadGmv: number; directGmv: number }[];
  /** true = số ads cũ >30', worker đang kéo tươi — FE tự nạp lại sau ~45s (12/09). */
  adsRefreshing?: boolean;
  /** Mốc số ads hiện có (ISO) — nút Làm mới so mốc này để biết lượt kéo mới xong. */
  adsSyncedAt?: string | null;
  gms?: ShopeeGmsOverview | null;
}

export interface ShopeeGmsReportRow {
  windowKey: "7d" | "30d";
  /** Khoảng ngày sàn đã hỏi ("yyyy-mm-dd", ngày trọn, bỏ hôm nay). */
  startKey: string;
  endKey: string;
  campaignId: string | null;
  expense: number;
  impression: number;
  clicks: number;
  broadOrder: number;
  broadGmv: number;
  directOrder: number;
  directGmv: number;
  roasBroad: number | null;
  syncedAt: string;
}

export interface ShopeeGmsOverview {
  /** active | eligible | not_whitelisted | not_have_enough_sku | exclusive_with_other_campaign | error:<mã> */
  status: string;
  checkedAt: string | null;
  reports: ShopeeGmsReportRow[];
  /** ROAS hòa vốn cấp shop để tô màu (GMS phủ mọi SP của gian). */
  shopBreakevenRoas: number | null;
  /** Cấu hình GMS Hubsell đã đặt / còn nhớ (25/09) — null khi chưa ghi gì từ Hubsell (Shopee không có API đọc). */
  campaign: ShopeeGmsCampaignMemory | null;
}

export interface ShopeeGmsHistoryEntry {
  at: string;
  action: string;
  payload: Record<string, unknown>;
  status: "SUCCESS" | "FAILED";
  error?: string;
}

export interface ShopeeGmsCampaignMemory {
  campaignId: string;
  /** ongoing | paused — theo lệnh cuối Hubsell gửi. */
  state: string;
  dailyBudget: number | null;
  /** 0/null = Shopee tự đấu thầu; >0 = mục tiêu ROAS. */
  roasTarget: number | null;
  createdByHubsellAt: string | null;
  lastAction: string | null;
  lastActionAt: string | null;
  lastError: string | null;
  history: ShopeeGmsHistoryEntry[];
}

export type ShopeeGmsEditAction = "pause" | "resume" | "change_budget" | "change_roas_target";

/** Bật GMV Max cấp shop — lệnh thật lên sàn, tiền tiêu từ hôm nay (chỉ Shopee). roasTarget 0/bỏ = Shopee tự đấu thầu. */
export function createShopeeGms(input: { channelId: string; dailyBudget: number; roasTarget?: number }) {
  return apiFetch<{ message: string; campaignId: string }>(`/api/quang-cao/shopee/gms/create`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Tạm dừng / bật lại / đổi ngân sách / đổi mục tiêu ROAS của GMV Max cấp shop — lệnh thật lên sàn. */
export function editShopeeGms(input: {
  channelId: string;
  action: ShopeeGmsEditAction;
  dailyBudget?: number;
  roasTarget?: number;
}) {
  return apiFetch<{ message: string; campaignId: string | null }>(`/api/quang-cao/shopee/gms/edit`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Loại SP khỏi GMV Max (remove) / đưa lại (add) — lệnh thật lên sàn, ≤30 SP mỗi lô. */
export function editShopeeGmsItems(input: { channelId: string; action: "add" | "remove"; itemIds: string[] }) {
  return apiFetch<{ message: string; done: number }>(`/api/quang-cao/shopee/gms/items/edit`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface ShopeeGmsExcludedResponse {
  campaignId: string | null;
  total: number;
  rows: Array<{ itemId: string; name: string }>;
}

/** SP đã bị loại khỏi GMV Max — đọc SỐNG từ sàn. */
export function fetchShopeeGmsExcluded(channelId: string) {
  return apiFetch<ShopeeGmsExcludedResponse>(
    `/api/quang-cao/shopee/gms/excluded?channelId=${encodeURIComponent(channelId)}`
  );
}

export interface ShopeeGmsItemRow {
  itemId: string;
  name: string;
  expense: number;
  clicks: number;
  broadOrder: number;
  broadGmv: number;
  roasBroad: number | null;
  /** ROAS hòa vốn của chính SP (bảng hòa vốn SP) — null khi thiếu giá vốn / chưa đủ đơn. */
  breakevenRoas: number | null;
  lossBeforeAds: boolean;
}

export interface ShopeeGmsItemsResponse {
  windowKey: "7d";
  startKey: string | null;
  endKey: string | null;
  syncedAt: string | null;
  rows: ShopeeGmsItemRow[];
}

/** Từng SP trong GMV Max cấp shop (7 ngày trọn) kèm hòa vốn SP — đọc DB, không gọi sàn. */
/**
 * SOI MỘT CHIẾN DỊCH THEO ID (19/10, docs ADS-SHOPEE-KHAI-THAC-API mục 15) — đọc thuần. Dùng khi
 * Seller Center có chiến dịch "đang chạy" (Chiến dịch Nhóm nhiều SP) mà bảng Hubsell không thấy:
 * hỏi từng nhóm endpoint Shopee với đúng id, trả JSON nguyên văn để đọc.
 */
export function probeShopeeCampaignById(channelId: string, campaignId: string) {
  return apiFetch<Record<string, unknown>>(
    `/api/quang-cao/shopee/campaigns/probe?channelId=${encodeURIComponent(channelId)}&campaignId=${encodeURIComponent(campaignId)}`
  );
}

/**
 * THÊM chiến dịch Nhóm nhiều SP theo id Seller Center (docs mục 15.7): Shopee không liệt kê loại này qua API
 * nhưng trả số theo ngày khi biết id → Hubsell lưu dòng "group", chỉ đọc số, Trợ lý chỉ cảnh báo.
 */
export function addShopeeGroupCampaign(channelId: string, campaignId: string) {
  return apiFetch<{ id: string; campaignId: string; name: string; perfDaysUpserted: number; message: string }>(
    `/api/quang-cao/shopee/campaigns/group`,
    { method: "POST", body: JSON.stringify({ channelId, campaignId }) }
  );
}

/** Bỏ theo dõi chiến dịch Nhóm (xóa dòng + số theo ngày trong Hubsell; không đụng sàn). */
export function removeShopeeGroupCampaign(rowId: string, channelId: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/quang-cao/shopee/campaigns/group/${encodeURIComponent(rowId)}?channelId=${encodeURIComponent(channelId)}`,
    { method: "DELETE" }
  );
}

export function fetchShopeeGmsItems(channelId: string) {
  return apiFetch<ShopeeGmsItemsResponse>(
    `/api/quang-cao/shopee/gms/items?channelId=${encodeURIComponent(channelId)}`
  );
}

export interface AdsRefreshResult {
  queued: boolean;
  adsSyncedAt: string | null;
  message: string;
}

/**
 * Nút LÀM MỚI (12/09): yêu cầu worker kéo số ads ngay (không gọi sàn trong
 * request). Chống spam 2' phía backend → queued=false kèm message.
 */
export function requestAdsRefresh(channelId: string, platform: AdsPlatform = "shopee") {
  return apiFetch<AdsRefreshResult>(`/api/quang-cao/${platform}/refresh`, {
    method: "POST",
    body: JSON.stringify({ channelId }),
  });
}

/** Sàn của Trợ lý quảng cáo dữ liệu thật — backend đăng ký cùng bộ route cho cả hai. */
export type AdsPlatform = "shopee" | "lazada";

export function fetchShopeeAdsDashboard(params: {
  channelId?: string;
  /** Khoảng ngày của bộ lọc chuẩn (?from=&to=, ngày sàn); backend trần 90 ngày. */
  range?: DateRange;
  /** Mặc định "shopee" — trang Lazada truyền "lazada" (payload y hệt). */
  platform?: AdsPlatform;
}) {
  const q = new URLSearchParams(rangeToQuery(params.range));
  if (params.channelId) q.set("channelId", params.channelId);
  const qs = q.toString();
  return apiFetch<ShopeeAdsDashboard>(
    `/api/quang-cao/${params.platform ?? "shopee"}${qs ? `?${qs}` : ""}`
  );
}

/** Lưu luật Trợ lý riêng của một gian (backend normalize trước khi lưu). */
export function saveShopeeAssistantConfig(
  channelId: string,
  config: ShopeeAssistantConfig,
  platform: AdsPlatform = "shopee"
) {
  return apiFetch<{ message: string; config: ShopeeAssistantConfig }>(
    `/api/quang-cao/${platform}/assistant-config`,
    { method: "PUT", body: JSON.stringify({ channelId, config }) }
  );
}

/** Chủ shop quyết một cảnh báo ("" = gỡ quyết định, cảnh báo hiện lại). */
export function decideShopeeAdsCampaign(
  campaignRowId: string,
  decision: ShopeeAssistantDecision,
  verdict: string,
  platform: AdsPlatform = "shopee"
) {
  return apiFetch<{ message: string }>(
    `/api/quang-cao/${platform}/campaigns/${campaignRowId}/decision`,
    { method: "POST", body: JSON.stringify({ decision, verdict }) }
  );
}

// ----- Chuông thông báo trong app (Tầng 3) -----

export interface AppNotification {
  id: string;
  /** Nhóm sự kiện: ops-alert | return | system… */
  type: string;
  title: string;
  body: string | null;
  /** Deep-link nội bộ — bấm thông báo là điều hướng tới đây. */
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export function fetchNotifications() {
  return apiFetch<{ items: AppNotification[]; unread: number }>(
    "/api/notifications"
  );
}

/** Đánh dấu ĐÃ ĐỌC — không truyền ids là đánh dấu toàn bộ. */
export function markNotificationsRead(ids?: string[]) {
  return apiFetch<{ marked: number }>("/api/notifications/read", {
    method: "POST",
    body: JSON.stringify(ids && ids.length > 0 ? { ids } : {}),
  });
}

/**
 * URL stream SSE của chuông — EventSource không gắn được header Authorization
 * nên token đi qua query param (backend verify y như requireAuth).
 */
export function notificationStreamUrl(): string {
  return `${API_URL}/api/notifications/stream?token=${encodeURIComponent(getToken() ?? "")}`;
}

// ----- Trợ lý Hubsell (bong bóng chat hỏi số liệu vận hành — tầng luật) -----

export interface AssistantAnswerRow {
  label: string;
  value: string;
  /** pos = xanh (lãi), neg = đỏ (lỗ/cảnh báo). */
  tone?: "pos" | "neg";
}

export interface AssistantReply {
  /** answered = có số; clarify = hỏi lại bằng chip; miss = chưa hiểu (đã ghi
   *  log để bồi luật); analysis = câu phân tích chờ tầng AI gói cao. */
  outcome: "answered" | "clarify" | "miss" | "analysis";
  text: string;
  rows?: AssistantAnswerRow[];
  link?: { href: string; label: string };
  chips?: { intent: string; label: string }[];
  suggestions?: string[];
  /** Biểu đồ cột mini (báo cáo tuần/tháng) — doanh thu theo ngày. */
  chart?: { caption: string; points: { label: string; value: number }[] };
}

/** Hỏi trợ lý: câu chữ tự nhiên, hoặc intent đích danh khi bấm chip hỏi lại. */
export function askAssistant(data: { question?: string; intent?: string }) {
  return apiFetch<AssistantReply>("/api/assistant/ask", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** Câu mẫu cho màn chào của bong bóng chat. */
export function fetchAssistantSuggestions() {
  return apiFetch<{ suggestions: string[] }>("/api/assistant/suggestions");
}

// ============================================================
// SAO CHÉP SẢN PHẨM — /api/sao-chep-san-pham (docs/SAO-CHEP-SAN-PHAM.md)
// Tên một tính năng ba cách gọi: FE/quyền `copy-listing`, backend `listing-copy`,
// URL `sao-chep-san-pham` (tránh chữ ads — adblock). Kiểu dưới đây = hợp đồng
// dây với JobView/BatchSummary backend; trường chưa vẽ (remoteUrl, attempts…) giữ.
// ============================================================

export interface CopyListingChannel {
  id: string;
  shopName: string;
  channelName: ChannelName;
  apiConnected: boolean;
  productCount: number;
}

export interface CopyListingSource {
  key: string;
  title: string;
  imageUrl: string | null;
  variantCount: number;
  minPrice: number;
  maxPrice: number;
  skus: string[];
  linkedCount: number;
}

export interface CopyListingSourcePage {
  items: CopyListingSource[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CopyListingVariant {
  sku: string;
  name: string | null;
  price: number;
  stock: number;
  imageUrl: string | null;
  /** Khách bỏ phân loại này khỏi bài đăng (vượt trần phân loại sàn đích). */
  excluded?: boolean;
}

export interface CopyListingNormalized {
  title: string;
  description: string;
  images: string[];
  /** Ảnh chèn trong mô tả của nguồn — upload lại gian đích, ghép cuối mô tả. */
  descriptionImages: string[];
  categoryPath: string[] | null;
  brandName: string | null;
  weightGrams: number | null;
  dimensionsCm: { length: number; width: number; height: number } | null;
  options: { name: string; values: string[] }[];
  variants: CopyListingVariant[];
  attributes: { name: string; value: string }[];
}

export interface CopyListingAttributeDef {
  id: string;
  name: string;
  required: boolean;
  type: "select" | "text" | "number";
  options?: string[];
  /** Ô đo lường: đơn vị sàn nhận; giá trị lưu dạng "480 ML". */
  units?: string[];
  /** Ô ngày: giá trị lưu là dấu thời gian giây dạng chữ. */
  dateFormat?: "day" | "month";
}

export type CopyListingTargetStatus = "PENDING" | "QUEUED" | "RUNNING" | "LISTED" | "PENDING_REVIEW" | "FAILED";
export type CopyListingJobStatus = "DRAFT" | "SUBMITTED" | "DONE" | "PARTIAL" | "FAILED";

export interface CopyListingRequirements {
  brandRequired: boolean;
  weightRequired: boolean;
  dimensionsRequired: boolean;
  logisticsRequired: boolean;
  titleMin: number;
  titleMax: number;
  descriptionMin: number;
  descriptionMax: number;
  maxImages: number;
  maxOptions: number;
  maxVariants: number;
  /** Trần số giá trị trong một nhóm phân loại (Shopee/Lazada 20); thiếu = không kiểm. */
  maxOptionValues?: number;
}

export interface CopyListingTarget {
  id: string;
  channel: { id: string; shopName: string; channelName: ChannelName };
  categoryId: string | null;
  categoryName: string | null;
  categoryConfidence: number | null;
  attributes: Record<string, string>;
  attributeDefs: CopyListingAttributeDef[];
  requirements: CopyListingRequirements | null;
  brandId: string | null;
  brandName: string | null;
  logisticIds: string[];
  logisticOptions: { id: string; name: string; enabled: boolean }[];
  weightGrams: number | null;
  dimensionsCm: { length: number; width: number; height: number } | null;
  priceAdjustPercent: number;
  stock: number | null;
  missing: string[];
  /** Cảnh báo không chặn đăng (vd sku_duplicate trên Shopee/TikTok) — khớp WARNING_LABELS backend. */
  warnings: string[];
  status: CopyListingTargetStatus;
  error: string | null;
  remoteItemId: string | null;
  remoteUrl: string | null;
  attempts: number;
  listedAt: string | null;
}

export interface CopyListingJob {
  id: string;
  batchId: string;
  sourceType: "CHANNEL" | "PRODUCT" | "MANUAL";
  sourceChannel: { id: string; shopName: string; channelName: ChannelName } | null;
  sourceTitle: string;
  sourceImageUrl: string | null;
  source: CopyListingNormalized;
  status: CopyListingJobStatus;
  createdAt: string;
  submittedAt: string | null;
  finishedAt: string | null;
  targets: CopyListingTarget[];
}

export interface CopyListingTargetPatch {
  categoryId?: string | null;
  attributes?: Record<string, string>;
  brandId?: string | null;
  brandName?: string | null;
  logisticIds?: string[];
  weightGrams?: number | null;
  dimensionsCm?: { length: number; width: number; height: number } | null;
  priceAdjustPercent?: number;
  stock?: number | null;
}

const COPY_LISTING_BASE = "/api/sao-chep-san-pham";

export function fetchCopyListingChannels() {
  return apiFetch<{ items: CopyListingChannel[] }>(`${COPY_LISTING_BASE}/channels`);
}

export function fetchCopyListingSources(params: {
  type: "channel" | "product";
  channelId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const q = new URLSearchParams({ type: params.type });
  if (params.channelId) q.set("channelId", params.channelId);
  if (params.search) q.set("search", params.search);
  if (params.page) q.set("page", String(params.page));
  if (params.pageSize) q.set("pageSize", String(params.pageSize));
  return apiFetch<CopyListingSourcePage>(`${COPY_LISTING_BASE}/sources?${q.toString()}`);
}

export function updateCopyListingSource(
  id: string,
  body: {
    title?: string;
    description?: string;
    variants?: { index: number; price?: number; stock?: number; sku?: string; excluded?: boolean }[];
    /** Thay toàn bộ danh sách ảnh bài đăng (≤ 9; ảnh đầu = bìa) — xóa ảnh cũ / thêm ảnh mới (30/10). */
    images?: string[];
    /** Ảnh chèn trong mô tả CÒN GIỮ (chỉ bỏ được, không thêm mới; rỗng = bỏ hết) — 27/11. */
    descriptionImages?: string[];
  }
) {
  return apiFetch<CopyListingJob>(`${COPY_LISTING_BASE}/jobs/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

/**
 * Xin kéo danh mục sản phẩm của gian nguồn (sản phẩm mới đăng trên sàn chưa về vì worker chỉ kéo mỗi đêm).
 * 03/11/2026: máy chủ trả `queued` = worker kéo trong vài phút → hỏi fetchCopyListingSyncStatus tới khi xong.
 */
export function syncCopyListingSources(channelId: string) {
  return apiFetch<{
    queued?: boolean;
    skipped: boolean;
    lastProductSyncAt: string | null;
    scanned: number;
    created: number;
    updated: number;
  }>(`${COPY_LISTING_BASE}/sources/sync`, { method: "POST", body: JSON.stringify({ channelId }) });
}

/** Lượt xin kéo danh mục của gian nguồn xong chưa (pending=false), lỗi gì (productSyncError). */
export function fetchCopyListingSyncStatus(channelId: string) {
  return apiFetch<{ pending: boolean; lastProductSyncAt: string | null; productSyncError: string | null }>(
    `${COPY_LISTING_BASE}/sources/sync-status?channelId=${encodeURIComponent(channelId)}`
  );
}

export function updateCopyListingTarget(jobId: string, targetId: string, patch: CopyListingTargetPatch) {
  return apiFetch<CopyListingJob>(`${COPY_LISTING_BASE}/jobs/${jobId}/targets/${targetId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export interface CopyListingCategoryNode {
  id: string;
  name: string;
  parentId: string | null;
  leaf: boolean;
}

/** Cây danh mục xổ cha → con: parentId = con của một nút; selectedId = điền sẵn chuỗi đã chọn. */
export function fetchCopyListingCategoryTree(
  jobId: string,
  targetId: string,
  params: { parentId?: string | null; selectedId?: string | null }
) {
  const qs = new URLSearchParams();
  if (params.parentId) qs.set("parentId", params.parentId);
  if (params.selectedId) qs.set("selectedId", params.selectedId);
  return apiFetch<{ path: string[]; levels: CopyListingCategoryNode[][] }>(
    `${COPY_LISTING_BASE}/jobs/${jobId}/targets/${targetId}/category-tree?${qs.toString()}`
  );
}

export function fetchCopyListingBrands(jobId: string, targetId: string, q: string, categoryId?: string | null) {
  const qs = new URLSearchParams({ q });
  if (categoryId) qs.set("categoryId", categoryId);
  return apiFetch<{ items: { id: string; name: string; note?: string }[] }>(
    `${COPY_LISTING_BASE}/jobs/${jobId}/targets/${targetId}/brands?${qs.toString()}`
  );
}

// ----- Đợt nhiều sản phẩm (lát 2) -----

export interface CopyListingBatch {
  id: string;
  createdAt: string;
  jobs: CopyListingJob[];
  errors: { key: string; error: string }[];
}

export interface CopyListingBatchSummary {
  id: string;
  createdAt: string;
  sourceType: "CHANNEL" | "PRODUCT" | "MANUAL";
  productCount: number;
  firstTitle: string;
  firstImageUrl: string | null;
  channelCount: number;
  targets: { status: CopyListingTargetStatus; shopName: string; channelName: ChannelName }[];
  status: CopyListingJobStatus;
}

export function fetchCopyListingBatches(page = 1, pageSize = 20) {
  return apiFetch<{ items: CopyListingBatchSummary[]; total: number; page: number; pageSize: number }>(
    `${COPY_LISTING_BASE}/batches?page=${page}&pageSize=${pageSize}`
  );
}

/** Đợt từ gian đã nối / kho; nguồn "Tạo mới" đi qua createCopyListingManualJob. */
export function createCopyListingBatch(body: {
  sourceType: "CHANNEL" | "PRODUCT";
  sourceChannelId?: string;
  sourceKeys: string[];
  targetChannelIds: string[];
}) {
  return apiFetch<CopyListingBatch>(`${COPY_LISTING_BASE}/batches`, { method: "POST", body: JSON.stringify(body) });
}

/** Nguồn "Tạo mới" (docs/SAO-CHEP-SAN-PHAM.md mục 24): sản phẩm khách tự soạn. */
export interface CopyListingManualPayload {
  title: string;
  description: string;
  images: string[];
  descriptionImages: string[];
  brandName?: string | null;
  weightGrams: number | null;
  dimensionsCm: { length: number; width: number; height: number } | null;
  options: { name: string; values: string[] }[];
  /** `costPrice` = giá vốn của riêng phân loại (ghi vào Tổng kho); vắng = dùng giá vốn chung của bài. */
  variants: { sku: string; name: string; price: number; stock: number; imageUrl: string | null; excluded?: boolean; costPrice?: number | null }[];
  /** Giá vốn mặc định ghi vào SKU kho (tùy chọn). */
  costPrice?: number | null;
}

export function createCopyListingManualJob(body: { listing: CopyListingManualPayload; targetChannelIds: string[] }) {
  return apiFetch<CopyListingJob>(`${COPY_LISTING_BASE}/jobs`, {
    method: "POST",
    body: JSON.stringify({ sourceType: "MANUAL", ...body }),
  });
}

/**
 * "Chỉ lưu vào Tổng kho" (docs mục 33): ghi SKU kho ngay, không đăng gian nào.
 * `origin` (docs mục 34, 05/11/2026): sao chép từ một sản phẩm trên gian — máy chủ không chặn mã trùng
 * với gian, cho mã ngắn < 6 ký tự, ghi vết gian nguồn.
 */
export function saveCopyListingWarehouseOnly(listing: CopyListingManualPayload, origin?: { channelId: string; itemId: string }) {
  return apiFetch<{ jobId: string; created: number; skipped: number }>(`${COPY_LISTING_BASE}/warehouse-only`, {
    method: "POST",
    body: JSON.stringify(origin ? { listing, origin } : { listing }),
  });
}

/** Bản nháp đầy đủ của một sản phẩm trên gian (hỏi sàn) — đổ vào form Tạo sản phẩm mới (docs mục 34). */
export function fetchCopyListingSourceDraft(channelId: string, key: string) {
  const q = new URLSearchParams({ channelId, key });
  return apiFetch<{
    channel: { id: string; shopName: string; channelName: ChannelName };
    listing: CopyListingNormalized & { sizeChartImageUrl?: string | null };
  }>(`${COPY_LISTING_BASE}/sources/draft?${q.toString()}`);
}

/** Thẻ "Đạt chuẩn sàn" sống — byPlatform null = form chưa đủ cấu trúc (reason nói vì sao). */
export function checkCopyListingDraft(listing: CopyListingManualPayload) {
  return apiFetch<{ byPlatform: Record<ChannelName, string[]> | null; reason?: string }>(`${COPY_LISTING_BASE}/check`, {
    method: "POST",
    body: JSON.stringify({ listing }),
  });
}

/** Mã SKU đã có ở Tổng kho / gian đã nối (`kind` phân biệt — sao chép từ sàn chỉ chặn `warehouse`). */
export function checkCopyListingSkus(skus: string[]) {
  return apiFetch<{ taken: { sku: string; where: string; kind?: "warehouse" | "channel" }[] }>(`${COPY_LISTING_BASE}/sku-check`, {
    method: "POST",
    body: JSON.stringify({ skus }),
  });
}

/** Trần form Tạo mới + trần ảnh theo gói của chủ shop. */
export function fetchCopyListingManualLimits() {
  return apiFetch<{ images: number; descriptionImages: number; options: number; variants: number; imageQuota: { used: number; max: number | null } }>(
    `${COPY_LISTING_BASE}/manual-limits`
  );
}

/** Tải ảnh sản phẩm (đã nén) → URL bền. */
export function uploadCopyListingImage(image: Blob) {
  return apiFetch<{ url: string }>(`${COPY_LISTING_BASE}/images`, {
    method: "POST",
    headers: { "Content-Type": image.type || "image/jpeg" },
    body: image,
  });
}

export function fetchCopyListingBatch(id: string) {
  return apiFetch<CopyListingBatch>(`${COPY_LISTING_BASE}/batches/${id}`);
}

export function submitCopyListingBatch(id: string) {
  return apiFetch<{
    queued: number;
    skipped: { jobId: string; targetId: string; shopName: string; missing: string[] }[];
    batch: CopyListingBatch;
  }>(`${COPY_LISTING_BASE}/batches/${id}/submit`, { method: "POST" });
}

export function applyCopyListingTargetToBatch(batchId: string, targetId: string) {
  return apiFetch<{ applied: number; batch: CopyListingBatch }>(
    `${COPY_LISTING_BASE}/batches/${batchId}/targets/${targetId}/apply`,
    { method: "POST" }
  );
}

// ============================================================
// VIDEO ĐÓNG HÀNG (/api/pack-videos) — docs/VIDEO-DONG-HANG-THIET-KE.md mục 5.
// Tài khoản chưa được mở nhận 403 FEATURE_LOCKED ở MỌI đường dưới đây; web không gọi
// khi cổng đóng (lib/use-feature.ts). Byte video không đi qua máy chủ: đường "url" trả
// đường dẫn ký sẵn hạn ngắn, trình duyệt đọc thẳng kho tệp.
// ============================================================

export type PackVideoKind = "PACK" | "UNBOX";
export type PackVideoStatus = "PENDING" | "STORED" | "DELETED" | "LOST";
/** Chip một chạm của tab Video đóng hàng. */
export type PackVideoChip = "all" | "returns" | "unmatched" | "pending" | "expiring";

/** Lý do đang giữ video (luật tự xóa W5, backend lib/pack-video-retention.ts). */
export type PackVideoHoldReason = "RETURN_OPEN" | "RETURN_DAMAGED" | "UNBOX_UNMATCHED" | "PARCEL_RETURNING";
/** Thẻ lọc của tab Đơn hoàn. */
export type PackVideoReturnCard = "all" | "has_pack" | "damaged_no_unbox" | "due_soon" | "no_video";
/** Sắp tab Đơn hoàn: hạn khiếu nại gần nhất trước (mặc định của tab) / mới báo hoàn trước. */
export type PackVideoReturnSort = "requested" | "due";

/** Một dòng hàng của đơn, bản gọn đủ để nhận ra món hàng trong video. */
export interface PackVideoOrderItem {
  name: string;
  variantName: string | null;
  quantity: number;
  imageUrl: string | null;
}

export interface PackVideoRow {
  id: string;
  kind: PackVideoKind;
  status: PackVideoStatus;
  trackingCode: string;
  /** null = tem chưa khớp được đơn nào. */
  orderId: string | null;
  orderCode: string | null;
  channelId: string | null;
  channelPlatform: ChannelName | null;
  shopName: string | null;
  /** Giờ bắt đầu quay (ISO). */
  recordedAt: string;
  durationSec: number;
  sizeBytes: number;
  width: number;
  height: number;
  recordedById: string;
  recordedByName: string | null;
  deviceName: string | null;
  /** true = thời lượng app báo lệch so với cỡ tệp thật — máy chủ gắn cờ, chưa trừ giờ. */
  durationFlag: boolean;
  /** Hạn giữ "YYYY-MM-DD" — null = chưa có hạn (chờ trạng thái đơn / đang giữ). */
  deleteAfter: string | null;
  holdReason: PackVideoHoldReason | null;
  order: {
    shippingStatus: ShippingStatus;
    returnStatus: ReturnStatus;
    hasReturn: boolean;
    items: PackVideoOrderItem[];
  } | null;
}

export interface PackVideoListParams {
  kind?: PackVideoKind;
  chip?: PackVideoChip;
  /** Lọc theo ngày quay; null / bỏ trống = toàn bộ thời gian. */
  range?: DateRange | null;
  /** Danh sách id gian (trang đổi từ bộ lọc sàn / gian). Rỗng = mọi gian. */
  channelIds?: string[];
  recordedById?: string;
  /** Mã vận đơn hoặc mã đơn, khớp theo tiền tố. */
  q?: string;
  cursor?: string;
  limit?: number;
}

function packVideoListQuery(params: PackVideoListParams, forList: boolean): string {
  const qs = new URLSearchParams(rangeToQuery(params.range ?? undefined));
  if (params.kind) qs.set("kind", params.kind);
  if (params.channelIds && params.channelIds.length > 0) qs.set("channelIds", params.channelIds.join(","));
  if (params.recordedById) qs.set("recordedById", params.recordedById);
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (forList) {
    if (params.chip && params.chip !== "all") qs.set("chip", params.chip);
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.limit) qs.set("limit", String(params.limit));
  }
  return qs.toString();
}

/** Danh sách video, phân trang bằng con trỏ (nextCursor = null là hết). */
export function fetchPackVideos(params: PackVideoListParams) {
  return apiFetch<{ items: PackVideoRow[]; nextCursor: string | null }>(
    `/api/pack-videos?${packVideoListQuery(params, true)}`
  );
}

/** Số trên các chip — cùng bộ lọc với danh sách, trừ chính chip đang chọn. */
export function fetchPackVideoSummary(params: PackVideoListParams) {
  return apiFetch<Record<PackVideoChip, number>>(
    `/api/pack-videos/summary?${packVideoListQuery(params, false)}`
  );
}

export interface PackVideoOrderDossier {
  order: {
    id: string;
    orderCode: string;
    trackingCode: string | null;
    channelPlatform: ChannelName;
    shopName: string;
    shippingStatus: ShippingStatus;
    returnStatus: ReturnStatus;
    returnRequestedAt: string | null;
    returnedAt: string | null;
    deliveredAt: string | null;
    items: PackVideoOrderItem[];
  };
  videos: PackVideoRow[];
}

/** Mọi video (đóng + khui) của MỘT đơn — nguồn của trang hồ sơ. */
export function fetchPackVideosByOrder(orderId: string) {
  return apiFetch<PackVideoOrderDossier>(`/api/pack-videos/by-order/${encodeURIComponent(orderId)}`);
}

/** Đường dẫn ký sẵn để XEM (download = false) hoặc TẢI VỀ một video; hết hạn thì xin lại. */
export function fetchPackVideoUrl(id: string, download: boolean) {
  return apiFetch<{ url: string; expiresAt: string }>(
    `/api/pack-videos/${encodeURIComponent(id)}/url?download=${download ? 1 : 0}`
  );
}

/** Chủ shop đồng ý lần đầu để bật Video đóng hàng — máy chủ ghi sổ đồng ý. */
export function acceptPackVideoConsent() {
  return apiFetch<{ ok: boolean }>("/api/pack-videos/consent", { method: "POST" });
}

/** Chủ shop tự xóa MỘT video đã lưu — không khôi phục được, giờ đã quay không cộng lại. */
export function deletePackVideo(id: string) {
  return apiFetch<{ id: string; status: PackVideoStatus }>(`/api/pack-videos/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/** Trong các đơn của MỘT trang danh sách, đơn nào đã có video — một lượt gọi cho cả trang. */
export function fetchPackVideoOrderFlags(orderIds: string[]) {
  return apiFetch<{ withVideo: string[] }>("/api/pack-videos/order-flags", {
    method: "POST",
    body: JSON.stringify({ orderIds }),
  });
}

export interface PackVideoReturnRow {
  orderId: string;
  orderCode: string;
  trackingCode: string | null;
  channelPlatform: ChannelName;
  shopName: string;
  returnType: "FAILED_DELIVERY" | "BUYER_RETURN";
  returnStatus: ReturnStatus;
  returnRequestedAt: string | null;
  packVideo: { id: string; durationSec: number } | null;
  unboxVideo: { id: string; durationSec: number } | null;
  complaintDue: ReturnComplaintDue;
}

export interface PackVideoReturnsResponse {
  cards: Record<PackVideoReturnCard, number>;
  items: PackVideoReturnRow[];
  nextCursor: string | null;
}

/** Tab Đơn hoàn: một dòng = một đơn có hoàn, kèm video đóng / video khui nếu có. */
export function fetchPackVideoReturns(params: {
  card?: PackVideoReturnCard;
  sort?: PackVideoReturnSort;
  /** Ô tìm: mã đơn / mã vận đơn chứa chuỗi này. */
  q?: string;
  cursor?: string;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.card && params.card !== "all") qs.set("card", params.card);
  if (params.sort) qs.set("sort", params.sort);
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.limit) qs.set("limit", String(params.limit));
  return apiFetch<PackVideoReturnsResponse>(`/api/pack-videos/returns?${qs.toString()}`);
}

/** Một dòng của tab Lịch sử xóa. `deleteRule` = mã luật máy chủ ghi (L1–L7, ACCOUNT). */
export interface PackVideoDeletedRow {
  id: string;
  trackingCode: string;
  kind: PackVideoKind;
  deleteRule: string | null;
  deletedAt: string | null;
}

/** Tab Lịch sử xóa: video hệ thống đã tự xóa, quay mới nhất trước; `q` = mã vận đơn bắt đầu bằng chuỗi này. */
export function fetchPackVideoDeleted(params: { q?: string; cursor?: string; limit?: number }) {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.limit) qs.set("limit", String(params.limit));
  return apiFetch<{ items: PackVideoDeletedRow[]; nextCursor: string | null }>(
    `/api/pack-videos/deleted?${qs.toString()}`
  );
}

export interface PackVideoStats {
  totalVideos: number;
  totalSeconds: number;
  avgSeconds: number;
  byDay: { day: string; videos: number; seconds: number }[];
  byRecorder: {
    recordedById: string;
    name: string | null;
    videos: number;
    seconds: number;
    avgSeconds: number;
    maxSeconds: number;
  }[];
  byChannel: { channelId: string; shopName: string | null; videos: number; seconds: number }[];
  longest: PackVideoRow[];
}

/** Tab Thống kê — chỉ gọi khi mở tab. */
export function fetchPackVideoStats(range?: DateRange | null) {
  const qs = new URLSearchParams(rangeToQuery(range ?? undefined));
  return apiFetch<PackVideoStats>(`/api/pack-videos/stats?${qs.toString()}`);
}

/** Một dòng sổ giờ: mua / Hubsell cấp / điều chỉnh. */
export interface PackVideoHourLedgerRow {
  id: string;
  kind: "PURCHASE" | "GRANT" | "ADJUST";
  /** Dương = cộng, âm = điều chỉnh giảm. */
  seconds: number;
  amountVnd: number | null;
  note: string | null;
  createdAt: string;
  invoiceNo: string | null;
}

/** Số giờ quay của chủ shop: đã mua · đã quay · còn lại (còn lại ĐƯỢC ÂM khi quay lố) + giá + sổ giờ. */
export interface PackVideoHours {
  purchasedSeconds: number;
  usedSeconds: number;
  remainingSeconds: number;
  /** false = chưa mở thanh toán: hộp mua hiện giá + phép tính, nút thanh toán báo chưa mở. */
  salesOpen: boolean;
  /** Máy chủ là nơi tính tiền; web chỉ hiện phép tính theo đúng các số này. */
  pricing: { priceVnd: number; minHours: number; maxHours: number; presets: number[] };
  ledger: PackVideoHourLedgerRow[];
}

export function fetchPackVideoHours() {
  return apiFetch<PackVideoHours>("/api/pack-videos/hours");
}

// ---------- Tải video lên từ màn quay bằng webcam (components/orders/videos/record) ----------

/** Thân lượt báo "đã quay xong" — `clientId` giữ nguyên khi thử lại để không sinh dòng trùng. */
export interface PackVideoBeginPayload {
  clientId: string;
  trackingCode: string;
  kind: PackVideoKind;
  /** ISO. */
  recordedAt: string;
  durationSec: number;
  sizeBytes: number;
  width: number;
  height: number;
  deviceName: string | null;
}

export interface PackVideoSignedPart {
  partNumber: number;
  url: string;
}

/** Cách tải do máy chủ quyết theo cỡ tệp: một lượt PUT, hoặc theo mảnh. */
export type PackVideoUploadPlan =
  | { mode: "single"; url: string; headers: Record<string, string>; expiresAt: string }
  | {
      mode: "multipart";
      partSize: number;
      parts: PackVideoSignedPart[];
      /** Mảnh kho đang giữ (chỉ có khi gọi lại) — bỏ qua các mảnh này. */
      uploadedParts?: number[];
      expiresAt: string;
    };

/** Số giờ đi kèm câu trả lời của bước xin vé tải / báo tải xong (M2.2) — vắng mặt ở máy chủ bản cũ. */
export type PackVideoHoursBalance = Pick<PackVideoHours, "purchasedSeconds" | "usedSeconds" | "remainingSeconds">;

export interface PackVideoBeginResponse {
  video: { id: string; status: PackVideoStatus };
  /** null = video này đã lên kho từ lượt trước. */
  upload: PackVideoUploadPlan | null;
  hours?: PackVideoHoursBalance;
}

// ---------- VÉ PHIÊN QUAY (M2.1, 26/11/2026 — docs/VIDEO-DONG-HANG-THIET-KE.md mục 38) ----------
// Màn quay xin MỘT vé 10 phút rồi gửi kèm ở bốn đường nóng (hỏi tem, xin vé tải, ký mảnh, báo tải xong); trong hạn vé
// máy chủ không đọc database để xác thực. Vé chỉ là LỐI TẮT: không xin được vé (máy chủ bản cũ, mất mạng, đang tắt)
// thì các đường đó vẫn chạy bằng token đăng nhập như trước — không có cách hỏng mới.

/** Xin vé mới trước khi vé cũ hết hạn ngần này (đồng hồ máy khách; vé hết hạn thật thì máy chủ tự rơi về xác thực thường). */
const PACK_TICKET_RENEW_BEFORE_MS = 60_000;
/** Xin vé hỏng / máy chủ không cấp → thôi hỏi trong ngần này. */
const PACK_TICKET_RETRY_MS = 60_000;

let packTicket: { forToken: string; value: string | null; untilMs: number; uploadV2: boolean } | null = null;
let packTicketInflight: Promise<void> | null = null;

async function packSessionHeaders(): Promise<Record<string, string>> {
  const token = getToken();
  if (!token) return {};
  // Vé gắn với ĐÚNG phiên đăng nhập đã xin nó: đăng xuất / đổi tài khoản thì bỏ vé cũ.
  if (!packTicket || packTicket.forToken !== token || Date.now() >= packTicket.untilMs) {
    packTicketInflight ??= (async () => {
      let value: string | null = null;
      let untilMs = Date.now() + PACK_TICKET_RETRY_MS;
      // Máy chủ có bảo dùng đường tải BẢN 2 không (M2.4) — vắng mặt (máy chủ bản cũ) / xin vé hỏng = không.
      let uploadV2 = false;
      try {
        const r = await apiFetch<{ ticket: string | null; ttlSec: number; uploadV2?: boolean }>("/api/pack-videos/session", {
          method: "POST",
          body: "{}",
        });
        uploadV2 = r.uploadV2 === true;
        if (r.ticket && r.ttlSec > 0) {
          value = r.ticket;
          untilMs = Date.now() + Math.max(PACK_TICKET_RETRY_MS, r.ttlSec * 1000 - PACK_TICKET_RENEW_BEFORE_MS);
        }
      } catch {
        // không có vé — gọi bằng token đăng nhập
      }
      packTicket = { forToken: token, value, untilMs, uploadV2 };
      packTicketInflight = null;
    })();
    await packTicketInflight;
  }
  return packTicket && packTicket.forToken === token && packTicket.value ? { "X-Pack-Session": packTicket.value } : {};
}

/** Bước 1: báo đã quay xong → dòng sổ PENDING + đường dẫn tải ký sẵn (ký cả cỡ và kiểu tệp). */
export async function beginPackVideoUpload(payload: PackVideoBeginPayload) {
  return apiFetch<PackVideoBeginResponse>("/api/pack-videos", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: await packSessionHeaders(),
  });
}

/** Xin ký lại mảnh khi đường dẫn hết hạn. */
export async function signPackVideoParts(id: string, partNumbers: number[]) {
  return apiFetch<{ parts: PackVideoSignedPart[]; uploadedParts: number[]; expiresAt: string }>(
    `/api/pack-videos/${encodeURIComponent(id)}/parts`,
    { method: "POST", body: JSON.stringify({ partNumbers }), headers: await packSessionHeaders() }
  );
}

/**
 * Bước cuối: báo tải xong. Máy chủ tự hỏi kho cỡ thật (và tự liệt kê mảnh khi tải theo mảnh) rồi mới
 * ghi STORED — trình duyệt không phải gửi ETag của từng mảnh.
 */
export async function completePackVideoUpload(id: string) {
  return apiFetch<{ video: { id: string; status: PackVideoStatus }; hours?: PackVideoHoursBalance }>(
    `/api/pack-videos/${encodeURIComponent(id)}/complete`,
    { method: "POST", body: JSON.stringify({}), headers: await packSessionHeaders() }
  );
}

// ---------- TẢI LÊN BẢN 2 — "vé không ghi" (M2.4, 26/11/2026) ----------
// Máy chủ KHÔNG ghi sổ lúc bắt đầu: trả một VÉ TẢI đã ký, màn quay gửi lại vé ở bước ký mảnh / báo xong.
// Chỉ dùng khi câu trả lời MỚI NHẤT của /session có `uploadV2: true` (lib/pack-video-recorder/upload-flow.ts).

/** Câu trả lời mới nhất của /session có bảo dùng đường tải bản 2 không (xin / làm mới vé phiên quay nếu cần). */
export async function packVideoUploadV2Enabled(): Promise<boolean> {
  await packSessionHeaders();
  return packTicket !== null && packTicket.forToken === getToken() && packTicket.uploadV2;
}

export interface PackVideoBeginV2Response extends PackVideoBeginResponse {
  /** null = clip này đã có dòng sổ từ trước → đi tiếp đường bản 1 theo `video.id`. */
  ticket: string | null;
}

/** Bước 1 bản 2. Máy chủ đang tắt bản 2 → ApiError 409 mã V2_OFF (quay về beginPackVideoUpload). */
export async function beginPackVideoUploadV2(payload: PackVideoBeginPayload) {
  return apiFetch<PackVideoBeginV2Response>("/api/pack-videos/v2", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: await packSessionHeaders(),
  });
}

/** Xin ký lại mảnh bằng vé tải. */
export async function signPackVideoPartsV2(ticket: string, partNumbers: number[]) {
  return apiFetch<{ parts: PackVideoSignedPart[]; uploadedParts: number[]; expiresAt: string }>("/api/pack-videos/v2/parts", {
    method: "POST",
    body: JSON.stringify({ ticket, partNumbers }),
    headers: await packSessionHeaders(),
  });
}

/** Bước cuối bản 2: báo tải xong bằng vé tải. Vé hết dùng được → ApiError 409 mã TICKET_INVALID (bắt đầu lại). */
export async function completePackVideoUploadV2(ticket: string) {
  return apiFetch<{ video: { id: string; status: PackVideoStatus }; hours?: PackVideoHoursBalance }>(
    "/api/pack-videos/v2/complete",
    { method: "POST", body: JSON.stringify({ ticket }), headers: await packSessionHeaders() }
  );
}

/** Đơn khớp với mã trên tem (màn quay hỏi trước lúc đang quay). */
export interface PackVideoTemMatch {
  orderId: string;
  orderCode: string;
  channelPlatform: ChannelName;
  shopName: string | null;
  items: PackVideoOrderItem[];
  /** Đơn có hoàn (cùng định nghĩa với tab Đơn hoàn: tình trạng hoàn khác "không hoàn"). */
  hasReturn: boolean;
  returnStatus: ReturnStatus;
  /** Đơn đã có video đóng / video khui nằm trên kho chưa. */
  hasPackVideo: boolean;
  hasUnboxVideo: boolean;
}

/**
 * Lúc quay (ISO) của video ĐÃ LƯU gần nhất cho chính tem này, theo loại; null = chưa có (26/12/2026). Có cả khi tem không
 * khớp đơn nào — tài khoản Hubsell Packing không có đơn, tem trùng chỉ nhận ra được qua đây.
 */
export interface PackVideoTemRecorded {
  pack: string | null;
  unbox: string | null;
}

/** `kind` = chế độ đang quay; khui hàng hoàn thì máy chủ thử thêm mã vận đơn chiều hoàn. `recorded` vắng = máy chủ bản cũ. */
export async function matchPackVideoTem(code: string, kind: PackVideoKind = "PACK") {
  return apiFetch<{ order: PackVideoTemMatch | null; recorded?: PackVideoTemRecorded }>(
    `/api/pack-videos/match?code=${encodeURIComponent(code)}&kind=${kind}`,
    { headers: await packSessionHeaders() }
  );
}

// ============================================================
// BÁN TẠI QUẦY — /api/pos (lát 1b, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 22)
// ============================================================

/** Một món bán được ở quầy. Không bao giờ có giá vốn. */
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

/** Một thẻ trên lưới: một MẪU hàng (các phân loại gom lại). */
export interface PosGroup {
  key: string;
  name: string;
  imageUrl: string | null;
  variantCount: number;
  minPrice: number;
  maxPrice: number;
  available: number;
  /** Có khi mẫu chỉ một phân loại: bấm thẻ là vào giỏ ngay. */
  product: PosProduct | null;
}

/** Tài khoản nhận chuyển khoản của quầy (để vẽ mã VietQR). */
export interface PosBank {
  bankBin: string;
  bankAccountNumber: string;
  bankAccountName: string;
}

export interface PosContext {
  /** Gian "Cửa hàng"; null = shop chưa bật quầy (gian tự sinh ở hóa đơn đầu tiên hoặc khi chủ shop bấm bật). */
  channel: { id: string; shopName: string | null } | null;
  cashierName: string | null;
  isOwner: boolean;
  hasProducts: boolean;
  /** Shop đã có ít nhất một gian (sàn hoặc quầy). Chưa có thì Tổng kho còn khóa — chủ shop phải bấm Bật Bán tại quầy. */
  hasAnyChannel: boolean;
  bank: PosBank | null;
  /** Đầu phiếu thanh toán (mọi trường có thể trống). */
  store: PosStore;
}

/** Đầu phiếu thanh toán của quầy — chủ shop nhập, thu ngân chỉ đọc để in. */
export interface PosStore {
  name: string | null;
  address: string | null;
  phone: string | null;
}

export function savePosStore(store: PosStore) {
  return apiFetch<{ store: PosStore }>("/api/pos/settings/store", { method: "PUT", body: JSON.stringify(store) });
}

export function fetchPosContext() {
  return apiFetch<PosContext>("/api/pos/context");
}

export function enablePos() {
  return apiFetch<{ channel: { id: string; shopName: string | null } }>("/api/pos/enable", { method: "POST" });
}

/** `null` = gỡ tài khoản (quầy thôi hiện mã QR). */
export function savePosBank(bank: PosBank | null) {
  return apiFetch<{ bank: PosBank | null }>("/api/pos/settings/bank", {
    method: "PUT",
    body: JSON.stringify(bank ?? { clear: true }),
  });
}

export function fetchPosGroups(params: { q: string; offset: number }, signal?: AbortSignal) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.offset) qs.set("offset", String(params.offset));
  const tail = qs.toString();
  return apiFetch<{ groups: PosGroup[]; nextOffset: number | null; capped: boolean }>(
    `/api/pos/products${tail ? `?${tail}` : ""}`,
    { signal }
  );
}

export function fetchPosVariants(key: string, signal?: AbortSignal) {
  return apiFetch<{ products: PosProduct[]; truncated: boolean }>(
    `/api/pos/products/variants?key=${encodeURIComponent(key)}`,
    { signal }
  );
}

/** Tra ĐÚNG một mã (mã vạch / mã SKU). `inactive` = số món khớp mã nhưng đang tắt bán. */
export function lookupPosCode(code: string) {
  return apiFetch<{ matches: PosProduct[]; inactive: number }>(
    `/api/pos/products/lookup?code=${encodeURIComponent(code)}`
  );
}

export interface PosSaleLineInput {
  productId: string;
  quantity: number;
  price: number;
  /** Thu ngân sửa giá tay (hoặc bấm "Giữ giá cũ") — máy chủ không so với giá niêm yết. */
  priceEdited: boolean;
}

export interface PosSaleInput {
  /** Khóa chống trùng do trình duyệt sinh — gửi lại cùng khóa không tạo hóa đơn thứ hai. */
  clientSaleId: string;
  lines: PosSaleLineInput[];
  discount: number;
  /** Tiền mặt khách ĐƯA (phần dư là tiền thừa). */
  cash: number;
  transfer: number;
  expectedTotal: number;
  allowOversell: boolean;
  note: string | null;
  /** Khách của hóa đơn; null = khách lẻ. Trả thiếu (ghi nợ) bắt buộc có khách. */
  customerId: string | null;
  /** Số ghi nợ màn hình đang hiện — máy chủ tính lại và từ chối khi lệch (DEBT_MISMATCH). */
  expectedDebt: number;
}

export interface PosSaleLine {
  /** Mã dòng hàng của hóa đơn — phiếu trả hàng chỉ đích danh dòng bằng mã này. */
  orderItemId: string;
  productId: string | null;
  skuCode: string;
  /** Tên dòng ĐÃ GỒM phân loại ("Tên - Phân loại", cùng khuôn với đơn sàn) — hiện thẳng, đừng nối thêm variantName. */
  name: string;
  variantName: string | null;
  quantity: number;
  /** Khách đã trả lại bao nhiêu của dòng này (lũy kế các phiếu trả). */
  returnedQuantity: number;
  price: number;
  amount: number;
  imageUrl: string | null;
}

export interface PosSale {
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
  /** Lũy kế hàng khách đã trả của hóa đơn: giá trị (đ) và số lượng (lát 3). */
  returnedAmount: number;
  returnedQuantity: number;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Phần ghi nợ lúc bán (0 = trả đủ). */
  debtAmount: number;
  /** Chỉ có ở bản chi tiết của hóa đơn bán nợ: hiện còn nợ / đã thu nợ cho hóa đơn này. */
  debtRemaining: number | null;
  debtCollected: number | null;
  /** Tổng nợ của khách ngay sau hóa đơn này (bản chi tiết của hóa đơn bán nợ). */
  debtBalanceAfter: number | null;
  /** Bản chi tiết: khách đã THẬT SỰ trả bao nhiêu cho hóa đơn này tới giờ (tiền lúc bán + thu nợ − đã trả lại). */
  paidNet: number | null;
  /**
   * Bản chi tiết: hóa đơn điện tử ĐÃ PHÁT HÀNH cho hóa đơn quầy này (chủ shop xuất tay ở Hóa đơn & Thuế), hoặc null.
   * Hủy / trả hàng ở quầy không tự lập hóa đơn điều chỉnh — màn hình nhắc người bán.
   */
  eInvoice: { invoiceNo: string | null; invoiceSeries: string | null; issuedAt: string | null } | null;
  /** Dòng thu ngân sửa giá tay — chủ shop soát. */
  priceEdits?: { productId: string; skuCode: string; listPrice: number; price: number }[];
  lines: PosSaleLine[];
}

/** Một dòng của lịch sử hóa đơn (không kèm dòng hàng). */
export type PosSaleHeader = Omit<PosSale, "lines" | "debtRemaining" | "debtCollected" | "debtBalanceAfter" | "paidNet" | "eInvoice">;

/** Dòng "giá vừa đổi" trong lỗi PRICE_CHANGED. */
export interface PosPriceChange {
  productId: string;
  skuCode: string;
  name: string;
  cartPrice: number;
  currentPrice: number;
}

/** Dòng "sổ không đủ hàng" trong lỗi INSUFFICIENT_STOCK. */
export interface PosShortLine {
  productId: string;
  skuCode: string;
  name: string;
  quantity: number;
  available: number;
}

/**
 * Lập hóa đơn. Lỗi nghiệp vụ là ApiError kèm `code` + `body`:
 * PRICE_CHANGED (body.changes), INSUFFICIENT_STOCK (body.lines), PRODUCT_UNAVAILABLE (body.products),
 * TOTAL_MISMATCH, PAYMENT_INVALID, BUSY (503 — hóa đơn CHƯA lập, bấm lại an toàn nhờ clientSaleId).
 */
export function createPosSale(input: PosSaleInput) {
  return apiFetch<{ sale: PosSale; replayed: boolean }>("/api/pos/sales", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// ----- Lịch sử, tổng kết, hủy, sao chép (lát 1c) -----

/** Lịch sử hóa đơn, mới nhất trước. Người bán chỉ thấy hóa đơn của mình. */
export function fetchPosSales(params: { cursor?: string | null; code?: string; today?: boolean }, signal?: AbortSignal) {
  const qs = new URLSearchParams();
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.code) qs.set("code", params.code);
  if (params.today) qs.set("day", "today");
  const tail = qs.toString();
  return apiFetch<{ sales: PosSaleHeader[]; nextCursor: string | null }>(`/api/pos/sales${tail ? `?${tail}` : ""}`, { signal });
}

/** Tổng kết hôm nay (giờ Việt Nam). `cash` / `transfer` là tiền THỰC vào, gồm thu nợ, đã trừ tiền trả lại do hủy. */
export interface PosDaySummary {
  from: string;
  saleCount: number;
  cancelledCount: number;
  revenue: number;
  cash: number;
  transfer: number;
  /** Phần ghi nợ của các hóa đơn còn hiệu lực hôm nay. */
  debt: number;
  /** Trong cash + transfer có bao nhiêu là tiền thu nợ. */
  collected: number;
  cancelled: { orderId: string; code: string; total: number; cancelReason: string | null; cancelledAt: string | null; cashierName: string | null }[];
  /** Phiếu trả hàng lập hôm nay (lát 3) — tiền trả lại đã nằm trong cash / transfer ở trên. */
  returns: { count: number; goodsValue: number; refundCash: number; refundTransfer: number; debtReduced: number };
}

export function fetchPosSummary() {
  return apiFetch<PosDaySummary>("/api/pos/sales/summary");
}

/**
 * `cancelDenied` / `returnDenied`: câu giải thích vì sao tài khoản này KHÔNG hủy / KHÔNG nhận trả hàng được cho hóa
 * đơn; null = được (hoặc hóa đơn đã hủy rồi). `returns`: các phiếu trả hàng của hóa đơn, cũ trước.
 */
export function fetchPosSale(orderId: string) {
  return apiFetch<{ sale: PosSale; returns: PosReturn[]; cancelDenied: string | null; returnDenied: string | null }>(
    `/api/pos/sales/${encodeURIComponent(orderId)}`
  );
}

/** Dữ liệu để nạp lại giỏ từ một hóa đơn cũ; `missing` = món đã xóa / tắt bán nên không nạp được. */
export interface PosSaleCopy {
  code: string;
  lines: { product: PosProduct; quantity: number; price: number }[];
  missing: { name: string; skuCode: string }[];
  discount: number;
  note: string | null;
  customer: { id: string; name: string; phone: string | null; debtBalance: number } | null;
}

export function fetchPosSaleCopy(orderId: string) {
  return apiFetch<PosSaleCopy>(`/api/pos/sales/${encodeURIComponent(orderId)}/copy`);
}

/** Hủy xong thì đã trả lại khách bao nhiêu theo từng phương thức và xóa bao nhiêu nợ. */
export interface PosCancelRefund {
  cash: number;
  transfer: number;
  debtCleared: number;
}

/** Hủy hóa đơn (bắt buộc lý do). Lỗi: CANCEL_FORBIDDEN (403), BUSY (503 — chưa hủy, bấm lại an toàn). */
export function cancelPosSale(orderId: string, reason: string) {
  return apiFetch<{ sale: PosSale; alreadyCancelled: boolean; refunded: PosCancelRefund | null }>(
    `/api/pos/sales/${encodeURIComponent(orderId)}/cancel`,
    { method: "POST", body: JSON.stringify({ reason }) }
  );
}

// ----- Trả hàng theo hóa đơn gốc (lát 3, docs mục 26) -----

export interface PosReturnLine {
  orderItemId: string;
  productId: string | null;
  skuCode: string;
  name: string;
  quantity: number;
  amount: number;
  /** false = sản phẩm đã bị xóa khỏi Tổng kho nên không cộng tồn được. */
  restocked: boolean;
}

/** Một phiếu trả hàng. goodsValue = debtReduced + refundCash + refundTransfer + notRefunded. */
export interface PosReturn {
  id: string;
  code: string;
  saleOrderId: string;
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
  reason: string;
  totalQuantity: number;
  goodsValue: number;
  debtReduced: number;
  refundCash: number;
  refundTransfer: number;
  notRefunded: number;
  lines: PosReturnLine[];
}

export interface PosReturnInput {
  /** Khóa chống bấm đúp: sinh MỘT lần cho mỗi lần mở hộp trả hàng. */
  clientRef: string;
  lines: { orderItemId: string; quantity: number }[];
  reason: string;
  refundMethod: "CASH" | "TRANSFER";
  /** Hai số màn hình đang hiện — máy chủ tính lại, lệch thì từ chối (lib/pos-return.ts). */
  expectedGoodsValue: number;
  expectedRefund: number;
}

/**
 * Lập phiếu trả hàng. Lỗi nghiệp vụ là ApiError kèm `code`: RETURN_FORBIDDEN (403), SALE_CANCELLED, OVER_QUANTITY
 * (body.maxQuantity), RETURN_VALUE_MISMATCH, REFUND_MISMATCH (409 — mở lại hóa đơn rồi làm lại), BUSY (503 — CHƯA ghi,
 * bấm lại an toàn nhờ clientRef).
 */
export function createPosReturn(orderId: string, input: PosReturnInput) {
  return apiFetch<{ ret: PosReturn; sale: PosSale; returns: PosReturn[]; replayed: boolean }>(
    `/api/pos/sales/${encodeURIComponent(orderId)}/returns`,
    { method: "POST", body: JSON.stringify(input) }
  );
}

// ----- Ca bán hàng: mở ca, kết ca + đếm két (lát 3, docs mục 27) -----

/** `closedAt` null = ca đang mở; khi đó các số là số SỐNG tới lúc đọc, chưa có tiền đếm / chênh lệch. */
export interface PosShift {
  id: string;
  cashierId: string;
  cashierName: string | null;
  openedAt: string;
  openingCash: number;
  closedAt: string | null;
  closedByName: string | null;
  cashIn: number;
  cashRefund: number;
  transferNet: number;
  saleCount: number;
  cashOut: number;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
  note: string | null;
}

export function fetchPosShiftCurrent() {
  return apiFetch<{ shift: PosShift | null }>("/api/pos/shifts/current");
}

export function openPosShift(openingCash: number) {
  return apiFetch<{ shift: PosShift; alreadyOpen: boolean }>("/api/pos/shifts/open", { method: "POST", body: JSON.stringify({ openingCash }) });
}

/** Kết ca. Lỗi EXPECTED_CHANGED (409, body.expectedCash): vừa có tiền vào / ra — xem số mới rồi kết lại. */
export function closePosShift(shiftId: string, input: { countedCash: number; cashOut: number; note: string | null; expectedCash: number }) {
  return apiFetch<{ shift: PosShift; alreadyClosed: boolean }>(`/api/pos/shifts/${encodeURIComponent(shiftId)}/close`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface PosShiftPage {
  shifts: PosShift[];
  total: number;
  totalCapped: boolean;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function fetchPosShifts(params: { page: number; pageSize: number }, signal?: AbortSignal) {
  return apiFetch<PosShiftPage>(`/api/pos/shifts?page=${params.page}&pageSize=${params.pageSize}`, { signal });
}

// ============================================================
// KHÁCH HÀNG + CÔNG NỢ (lát 2, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24)
// Thu ngân dùng /api/pos/customers… (lá warehouse.pos); màn Công nợ dùng /api/debts… (lá finance.debts).
// ============================================================

export interface DebtCustomer {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  /** Số dư nợ hiện tại (đ) — luôn bằng tổng các dòng sổ nợ của khách. */
  debtBalance: number;
  lastActivityAt: string | null;
  createdAt: string;
}

export type DebtMethod = "CASH" | "TRANSFER";
export type DebtEntryKind = "SALE" | "OPENING" | "ADJUST" | "PAYMENT" | "SALE_CANCEL" | "PAYMENT_VOID" | "SALE_RETURN";

export interface DebtEntry {
  id: string;
  kind: DebtEntryKind;
  /** Có dấu: dương = tăng nợ. */
  amount: number;
  /** Còn nợ của chứng từ dương (bán nợ / đầu kỳ / điều chỉnh tăng); loại khác = 0. */
  remaining: number;
  balanceAfter: number;
  saleOrderId: string | null;
  saleCode: string | null;
  /** Hóa đơn của dòng này đã bị hủy. Chỉ đúng ở đường đọc sổ (fetchDebtEntries). */
  saleCancelled: boolean;
  method: DebtMethod | null;
  note: string | null;
  occurredAt: string;
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
  voidedAt: string | null;
}

export interface DebtWriteResult {
  entry: DebtEntry;
  customer: DebtCustomer;
  /** true = lần bấm trước đã ghi rồi, lượt này không ghi thêm. */
  replayed: boolean;
}

export interface DebtCollectInput {
  amount: number;
  method: DebtMethod;
  note?: string | null;
  /** Khóa chống bấm đúp do trình duyệt sinh. */
  clientRef: string;
}

/** Ô chọn khách ở màn bán: không gõ gì → khách giao dịch gần đây. */
export function searchPosCustomers(q: string, signal?: AbortSignal) {
  return apiFetch<{ customers: DebtCustomer[] }>(`/api/pos/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`, { signal });
}

/** Thêm nhanh một khách tại quầy. Trùng số điện thoại → ApiError PHONE_EXISTS, `body.customer` là khách cũ. */
export function createPosCustomer(input: { name: string; phone?: string | null }) {
  return apiFetch<{ customer: DebtCustomer }>("/api/pos/customers", { method: "POST", body: JSON.stringify(input) });
}

export function fetchPosCustomer(id: string) {
  return apiFetch<{ customer: DebtCustomer }>(`/api/pos/customers/${encodeURIComponent(id)}`);
}

/** Thu nợ tại quầy. Lỗi: OVER_BALANCE (body.maxAmount = số nợ còn lại), BUSY. */
export function collectPosDebt(customerId: string, input: DebtCollectInput) {
  return apiFetch<DebtWriteResult>(`/api/pos/customers/${encodeURIComponent(customerId)}/collect`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Khung trang của hai bảng màn Công nợ. Máy chủ kéo `page` về trang cuối khi trang xin vượt quá. */
export interface DebtPageInfo {
  /** Số dòng của bộ lọc, đã chặn ở trần lật trang (10.000). */
  total: number;
  totalCapped: boolean;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface DebtCustomerList extends DebtPageInfo {
  customers: DebtCustomer[];
  totals: { owingCount: number; totalDebt: number; customerCount: number };
}

export function fetchDebtCustomers(params: { q?: string; filter: "owing" | "all"; page: number; pageSize: number }, signal?: AbortSignal) {
  const qs = new URLSearchParams({ filter: params.filter, page: String(params.page), pageSize: String(params.pageSize) });
  if (params.q) qs.set("q", params.q);
  return apiFetch<DebtCustomerList>(`/api/debts/customers?${qs.toString()}`, { signal });
}

export interface DebtCustomerInput {
  name: string;
  phone?: string | null;
  note?: string | null;
}

export function createDebtCustomer(input: DebtCustomerInput) {
  return apiFetch<{ customer: DebtCustomer }>("/api/debts/customers", { method: "POST", body: JSON.stringify(input) });
}

export function updateDebtCustomer(id: string, input: DebtCustomerInput) {
  return apiFetch<{ customer: DebtCustomer }>(`/api/debts/customers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Sổ nợ của một khách, mới nhất trước. */
export function fetchDebtEntries(customerId: string, params: { page: number; pageSize: number }, signal?: AbortSignal) {
  return apiFetch<{ customer: DebtCustomer; entries: DebtEntry[] } & DebtPageInfo>(
    `/api/debts/customers/${encodeURIComponent(customerId)}/entries?page=${params.page}&pageSize=${params.pageSize}`,
    { signal }
  );
}

/** Nợ đầu kỳ (OPENING) hoặc điều chỉnh (ADJUST, UP tăng / DOWN giảm — bắt buộc lý do). `date` dạng yyyy-MM-dd. */
export function recordDebtDoc(
  customerId: string,
  input: { kind: "OPENING" | "ADJUST"; amount: number; direction?: "UP" | "DOWN"; date?: string; note?: string | null; clientRef: string }
) {
  return apiFetch<DebtWriteResult>(`/api/debts/customers/${encodeURIComponent(customerId)}/entries`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function collectDebt(customerId: string, input: DebtCollectInput) {
  return apiFetch<DebtWriteResult>(`/api/debts/customers/${encodeURIComponent(customerId)}/collect`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Hủy một lần thu nhầm. Lỗi: VOID_FORBIDDEN (403), NOTHING_TO_VOID (409). */
export function voidDebtPayment(entryId: string, reason: string) {
  return apiFetch<DebtWriteResult>(`/api/debts/entries/${encodeURIComponent(entryId)}/void`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

// ============================================================
// MẪU CHÚ THÍCH TRÊN VẬN ĐƠN (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13–10.14)
// Kiểu chép từ backend/src/services/label-print/template/schema.ts + layout/ops.ts.
// ============================================================

/** Kiểu mẫu: chú thích nằm ở đâu trên tờ vận đơn. */
export type PrintLayout = "inside" | "tail" | "compact" | "trim1" | "trim2";

export interface PrintTemplate {
  /** Công tắc tổng. Tắt = in nguyên phiếu sàn. */
  enabled: boolean;
  layout: PrintLayout;
  /** `itemSku` = cột "SKU sản phẩm" (18/12/2026); máy chủ bản cũ chưa trả ô này → coi như tắt. */
  pickTable: { on: boolean; sku: boolean; itemSku?: boolean; variant: boolean; name: boolean; location: boolean };
  itemCount: boolean;
  express: boolean;
  /**
   * Công tắc "In ghi chú của đơn" — độc lập với `enabled`, mặc định bật. Tắt tùy chỉnh mà công tắc này bật thì
   * đơn có ghi chú vẫn được in ghi chú ở đuôi vận đơn (sàn có `notes` ở PrintTemplatePlatform).
   */
  orderNotes: boolean;
  /** Hai loại ghi chú — web không còn ô riêng, đi theo `orderNotes` (app bản cũ còn ô). */
  buyerNote: boolean;
  sellerNote: boolean;
  printedAt: boolean;
  shopMessage: string;
}

export interface PrintTemplateOverride {
  id: string;
  name: string;
  template: PrintTemplate;
  channelIds: string[];
}

export interface PrintTemplatePlatform {
  platform: ChannelName;
  /** Sàn đã có khuôn tem → in được đủ các khối. */
  ready: boolean;
  /** Chưa có khuôn nhưng bộ chèn cũ làm được: chỉ bảng sản phẩm + dòng nhắn. */
  legacy: boolean;
  /** Chỉ đơn của các hãng vận chuyển này in được chú thích; null / thiếu = mọi hãng. */
  carriers?: string[] | null;
  /**
   * Như `carriers` nhưng THEO KIỂU MẪU đang chọn (máy chủ từ 20/12/2026): mẫu có bảng sản phẩm (hai mẫu ô ghi chú, Rút
   * gọn) in được với mọi hãng đã có khuôn, mẫu Chuẩn của Shopee chỉ với hãng có chỗ ở đuôi tem. Thiếu = máy chủ bản cũ.
   */
  printCarriers?: Partial<Record<PrintLayout, string[] | null>> | null;
  /** Kiểu mẫu in ra được thật với sàn này; kiểu không có ở đây thì in theo "inside". */
  layouts?: PrintLayout[];
  /** Kiểu mẫu chỉ in được với đơn của các hãng này trên sàn (null / thiếu = mọi hãng sàn in được chú thích). */
  layoutCarriers?: Partial<Record<PrintLayout, string[] | null>>;
  /**
   * Mẫu "chỉ in ghi chú" (không cần bật tùy chỉnh) in được với sàn này: null / thiếu = chưa có;
   * `carriers` = chỉ đơn của các hãng này (null = mọi hãng).
   */
  notes?: { carriers: string[] | null } | null;
  /**
   * Mẫu Chuẩn của sàn này GIỮ NGUYÊN ô hàng hóa của sàn (Shopee, 10/12/2026): chỉ in ghi chú của đơn + dòng nhắn của
   * shop ở đuôi vận đơn; bảng sản phẩm, các dấu, giờ in không in ở mẫu Chuẩn.
   */
  tailOnlyInside?: boolean;
}

export interface PrintTemplateState {
  canEdit: boolean;
  limits: { shopMessageMax: number; overrideMax: number; nameMax: number };
  /** Shop đã lưu mẫu Mặc định bản mới chưa. */
  saved: boolean;
  /** Chưa lưu, đang hiện mẫu shop dùng trên app cũ. */
  fromLegacy: boolean;
  template: PrintTemplate;
  platforms: PrintTemplatePlatform[];
  overrides: PrintTemplateOverride[];
  channels: { id: string; shopName: string; platform: ChannelName; templateId: string | null }[];
  samples: { key: string; title: string }[];
}

export type PrintInk = "black" | "white" | "gray";

/** Lệnh vẽ của máy chủ, gốc TRÊN-TRÁI của khung (pt). `text.y` là đường chân chữ. */
export type PrintDrawOp =
  | { op: "rect"; x: number; y: number; w: number; h: number; fill?: PrintInk; stroke?: number }
  | { op: "text"; x: number; y: number; text: string; size: number; bold: boolean; ink: PrintInk }
  | { op: "line"; x1: number; y1: number; x2: number; y2: number; width: number; ink: PrintInk };

export interface PrintComposed {
  /** `notch`: khung ghi chú khuyết góc trên-trái (ôm một ô của tem, vd mã QR nhỏ trên tem TikTok). */
  frame: { width: number; height: number; notch?: { width: number; height: number } };
  ops: PrintDrawOp[];
  overflow: boolean;
  truncatedNotes: boolean;
  dropped: string[];
}

export interface PrintTemplatePreview {
  /** Tờ vẽ theo mẫu chỉ-in-ghi-chú (tùy chỉnh đang tắt): `label` rỗng, ghi chú của đơn mẫu (nếu có) ở `footer`. */
  notesOnly?: boolean;
  /** Tờ này chỉ được in thêm ở đuôi vận đơn, ô hàng hóa của sàn giữ nguyên — `label` rỗng. */
  tailOnly?: boolean;
  page: { width: number; height: number };
  zone: { left: number; top: number; width: number; height: number };
  label: PrintComposed;
  /** Dòng nhắn của shop in ở ĐUÔI tờ phiếu (tem có chỗ ở đuôi): khung gốc TRÊN-TRÁI + lệnh vẽ. */
  footer?: { zone: { left: number; top: number; width: number; height: number }; label: PrintComposed } | null;
  /** Tờ kèm cho đơn bảng hàng không vừa (rỗng khi gọn trong một tờ). */
  sheets: PrintComposed[];
  /** Kiểu mẫu máy chủ thực sự vẽ (sàn chưa in được kiểu đã chọn thì là "inside"). */
  layout: PrintLayout;
  /** Kiểu "Rút gọn": mảnh tem sàn được giữ (`from`) và chỗ mới của nó (`to`), gốc TRÊN-TRÁI. null = giữ cả tờ. */
  keep:
    | { from: { left: number; top: number; width: number; height: number }; to: { left: number; top: number }; scale: number }[]
    | null;
  /**
   * Mẫu khuyết: các ô của tem sàn bị xóa trắng (gốc TRÊN-TRÁI). Có → vẽ ĐỦ tem, phủ trắng các ô này rồi
   * mới vẽ các mảnh `keep` (mảnh đặt lại, vd dòng tiền thu) và `rules`. null / thiếu = không khuyết.
   */
  cover?: { left: number; top: number; width: number; height: number }[] | null;
  /** Nét kẻ Hubsell vẽ thêm trên trang rút gọn / mẫu khuyết (gốc TRÊN-TRÁI). */
  rules: { x1: number; y1: number; x2: number; y2: number }[];
  /** Hàng của đơn mẫu như sàn in trên tem. */
  lines: { name: string; variant: string | null; quantity: number }[];
  trackingCode: string;
  orderCode: string;
}

const PRINT_TEMPLATE_API = "/api/orders/label-template/v2";

export function fetchPrintTemplateState() {
  return apiFetch<PrintTemplateState>(PRINT_TEMPLATE_API);
}

export function savePrintTemplateDefault(template: PrintTemplate) {
  return apiFetch<{ template: PrintTemplate }>(`${PRINT_TEMPLATE_API}/default`, {
    method: "PUT",
    body: JSON.stringify({ template }),
  });
}

export function createPrintTemplateOverride(body: { name: string; template: PrintTemplate; channelIds: string[] }) {
  return apiFetch<{ id: string }>(`${PRINT_TEMPLATE_API}/overrides`, { method: "POST", body: JSON.stringify(body) });
}

export function updatePrintTemplateOverride(
  id: string,
  body: { name?: string; template?: PrintTemplate; channelIds?: string[] }
) {
  return apiFetch<{ ok: true }>(`${PRINT_TEMPLATE_API}/overrides/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function deletePrintTemplateOverride(id: string) {
  return apiFetch<{ ok: true }>(`${PRINT_TEMPLATE_API}/overrides/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Lệnh vẽ của tờ xem trước trên TEM MẪU + ĐƠN MẪU (không gọi sàn, không đọc đơn của shop). */
export function fetchPrintTemplatePreview(
  body: { platform: ChannelName; template: PrintTemplate; sample: string },
  signal?: AbortSignal
) {
  return apiFetch<PrintTemplatePreview>(`${PRINT_TEMPLATE_API}/preview`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

/** Tệp PDF tờ mẫu để bấm "In thử". */
export async function fetchPrintTemplatePreviewPdf(body: {
  platform: ChannelName;
  template: PrintTemplate;
  sample: string;
}): Promise<Blob> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${PRINT_TEMPLATE_API}/preview`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...body, format: "pdf" }),
    });
  } catch {
    throw new ApiError(0, networkErrorMessage(), NETWORK_BLOCKED_CODE);
  }
  if (!res.ok) {
    let message = `Máy chủ trả về lỗi ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // giữ thông báo mặc định
    }
    throw new ApiError(res.status, message);
  }
  return res.blob();
}

// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG (23/12/2026) — /api/flash-sale, docs/FLASH-SALE-TU-DONG.md
// Mục con của Trợ lý vận hành. Cây: Gian → Chiến dịch (MỘT khung giờ) → Sản phẩm sàn → Phân loại (lá),
// danh tính là ID sàn. Giá / tồn khuyến mãi / lãi do máy chủ tính (cùng hàm với worker) — màn hình chỉ hiển thị.
// ============================================================

/** live = đang gửi lệnh tạo đợt lên sàn thật; shadow = chạy thử (tính và ghi lại, chưa gửi sàn). */
export type FlashSaleMode = "live" | "shadow";
export type FlashSaleDiscountMode = "PERCENT" | "AMOUNT";

export interface FlashSaleChannelRow {
  id: string;
  shopName: string;
  channelName: ChannelName;
  /** Sàn đã chạy được tính năng. false thì `note` nói rõ vì sao chưa. */
  supported: boolean;
  note: string | null;
  /** Gian TikTok ủy quyền trước khi app có quyền tạo khuyến mãi (25/12/2026): phải Kết nối lại mới dùng được. */
  needsReauth: boolean;
  hibernated: boolean;
  campaignCount: number;
  enabledCount: number;
}

/**
 * Những điểm màn hình phải vẽ khác theo sàn (máy chủ: services/flash-sale/rules.ts › PLATFORM_TRAITS).
 * Màn hình đọc từ đây, không rẽ nhánh theo tên sàn.
 */
export interface FlashSaleTraits {
  /** "platform": khung giờ do sàn định, chỉ được chọn (Shopee). "free": shop tự đặt giờ (TikTok). */
  slotMode: "platform" | "free";
  /** Sàn cắt riêng tồn cho đợt từ lúc đợt được tạo. */
  holdsStock: boolean;
  /** Ô số lượng được bỏ trống = không giới hạn số bán ở giá Flash Sale. */
  stockLimitOptional: boolean;
  /** Tính được số đơn / doanh thu / lãi của từng đợt (sàn có ghi mã đợt trên đơn). */
  sessionResults: boolean;
  /** Sàn tính mức giảm tối thiểu trên giá nào: "original" = giá gốc (Shopee, đo 29/12/2026), "list" = giá đang bán. */
  discountBase: "original" | "list";
}

/** Bộ khung giờ của sàn theo kiểu ngày. Khung tính bằng phút trong ngày, giờ Việt Nam (1440 = 24:00). */
export interface FlashSaleSlotPattern {
  kind: "normal" | "sale";
  /** Các ngày ("2026-12-25") sàn mở bộ khung này trong tầm nhìn hiện có. */
  dates: string[];
  slots: { startMin: number; endMin: number }[];
}

export interface FlashSaleCampaignRow {
  id: string;
  name: string;
  slotStartMin: number;
  slotEndMin: number;
  repeatDaily: boolean;
  runDate: string | null;
  leadMinutes: number;
  purchaseLimit: number;
  enabled: boolean;
  productCount: number;
  /** Lần chạy kế: khung của sàn + lúc Hubsell đưa lên sàn. null = sàn chưa mở khung này trong tầm nhìn. */
  next: { startAt: string; endAt: string; createAt: string } | null;
}

/**
 * Kết quả một đợt đã lên sàn, gom từ đơn có mã đợt của sàn. Đơn = mọi đơn kể cả đơn hủy / hoàn; số bán,
 * doanh thu, lãi chỉ tính đơn không hủy / hoàn. Lãi ƯỚC TÍNH = doanh thu − phí sàn − giá vốn (cùng công
 * thức với rào không lỗ trên form); null = người xem không có quyền xem số tài chính.
 */
export interface FlashSaleSessionResult {
  orders: number;
  cancelledOrders: number;
  units: number;
  revenue: number;
  profit: number | null;
  /** Số cái đã bán mà dòng đơn chưa có giá vốn (lãi đang coi giá vốn 0 đ). */
  missingCostUnits: number;
}

export interface FlashSaleSessionRow {
  id: string;
  campaignId: string | null;
  startAt: string;
  endAt: string;
  /** SHADOW chạy thử · CREATED đã lên sàn · STALE đang dựng lại · FAILED · SKIPPED · ENDED · STOPPED đã dừng giữa khung. */
  status: string;
  productCount: number;
  leafCount: number;
  failedCount: number;
  reason: string | null;
  /** null = đợt chưa từng lên sàn (chạy thử / bỏ khung / lỗi), hoặc sàn không cho biết đơn nào thuộc đợt. */
  result: FlashSaleSessionResult | null;
}

export interface FlashSaleChannelDetail {
  mode: FlashSaleMode;
  channel: { id: string; shopName: string; channelName: ChannelName; supported: boolean; note: string | null; needsReauth: boolean };
  fee: { rate: number; source: "settled" | "default" };
  limits: {
    productsPerCampaign: number;
    campaignsPerChannel: number;
    nameMax: number;
    leadMinutesOptions: number[];
    leadMinutesDefault: number;
    discountMinPercent: number;
    discountMaxPercent: number;
    /** Mức % nhỏ nhất khách được nhập (điều kiện thật của sàn kiểm ở từng phân loại). */
    percentInputMin: number;
    promoStockMax: number;
    /** Khoảng % tồn khách được nhập khi đặt số lượng theo % tồn. */
    stockPercentMin: number;
    stockPercentMax: number;
    purchaseLimitMax: number;
  };
  traits: FlashSaleTraits;
  seesCost: boolean;
  /** synthetic = khung DỰ KIẾN (chưa hỏi được sàn). Sàn cho shop tự đặt giờ thì `patterns` rỗng. */
  slots: { synthetic: boolean; patterns: FlashSaleSlotPattern[] };
  lastRun: { at: string | null; status: string | null; error: string | null };
  campaigns: FlashSaleCampaignRow[];
  sessions: FlashSaleSessionRow[];
}

export type FlashSaleStockMode = "COUNT" | "PERCENT";

/** Một sản phẩm của chiến dịch: đúng các ô khách đặt. */
export interface FlashSaleProductDraft {
  itemId: string;
  discountMode: FlashSaleDiscountMode;
  discountValue: number;
  /** Cách đặt số lượng: "COUNT" = số cái mỗi phân loại; "PERCENT" = % của số còn bán được, lấy phần nguyên. */
  stockMode: FlashSaleStockMode;
  /** Theo `stockMode`: số cái (0 = không giới hạn, chỉ ở sàn có `traits.stockLimitOptional`) hoặc số %. */
  promoStock: number;
  allowLoss: boolean;
  /** Chỉ các phân loại khách ghi đè riêng — `promoStock` ở đây luôn là số cái. */
  leaves: { externalId: string; promoPrice: number | null; promoStock: number | null; excluded: boolean }[];
}

export interface FlashSaleLeafPlan {
  externalId: string;
  variantName: string | null;
  channelSku: string;
  listPrice: number;
  /** Giá làm mốc tính mức giảm theo luật sàn; lớn hơn `listPrice` khi sàn tính trên giá gốc và sản phẩm đang giảm giá sẵn. */
  basePrice: number;
  promoPrice: number;
  /** Mức giảm thật so với `basePrice` (%). */
  discountPercent: number;
  /** Số lượng đưa vào đợt; 0 khi `unlimited`. */
  promoStock: number;
  /** Không giới hạn số bán ở giá Flash Sale. */
  unlimited: boolean;
  /** Số còn bán được lúc tính. */
  available: number;
  /** null = người xem không có quyền tài chính. */
  cost: number | null;
  /** Giá hòa vốn; null = chưa có giá vốn (hoặc không có quyền xem). */
  floorPrice: number | null;
  profit: number | null;
  linked: boolean;
  ok: boolean;
  reason: string | null;
  reasonText: string | null;
  belowFloor: boolean;
}

/** Kết quả máy chủ tính cho một sản phẩm của chiến dịch. */
export interface FlashSaleProductPlan {
  itemId: string;
  name: string;
  imageUrl: string | null;
  okLeaves: number;
  needsLossConfirm: boolean;
  inSession: boolean;
  reason: string | null;
  leaves: FlashSaleLeafPlan[];
}

export interface FlashSalePreview {
  feeRate: number;
  feeSource: "settled" | "default";
  products: FlashSaleProductPlan[];
}

export interface FlashSaleCampaignDetail extends FlashSalePreview {
  id: string;
  name: string;
  slotStartMin: number;
  slotEndMin: number;
  repeatDaily: boolean;
  runDate: string | null;
  leadMinutes: number;
  purchaseLimit: number;
  enabled: boolean;
  drafts: FlashSaleProductDraft[];
}

export interface FlashSaleCampaignBody {
  name: string;
  slotStartMin: number;
  slotEndMin: number;
  repeatDaily: boolean;
  runDate: string | null;
  leadMinutes: number;
  purchaseLimit: number;
  enabled: boolean;
  products: FlashSaleProductDraft[];
}

export interface FlashSaleCandidate {
  itemId: string;
  name: string;
  imageUrl: string | null;
  leaves: number;
  minPrice: number;
  maxPrice: number;
  stock: number;
}

export interface FlashSaleSessionDetail extends Omit<FlashSaleSessionRow, "campaignId"> {
  skipped: { itemId: string; name: string; reason: string }[];
  products: {
    itemId: string;
    name: string;
    leaves: {
      externalId: string;
      variantName: string | null;
      listPrice: number;
      promoPrice: number;
      promoStock: number;
      /** Không giới hạn số bán; vắng = có giới hạn `promoStock`. */
      unlimited?: boolean;
      profit: number | null;
      /** Số cái đã bán trong đợt (không tính đơn hủy / hoàn); null = đợt chưa lên sàn hoặc sàn không cho biết. */
      sold: number | null;
      state: "ok" | "rejected" | "released";
      reason?: string;
    }[];
  }[];
}

const flashSaleBase = (channelId: string) => `/api/flash-sale/channels/${channelId}`;

export function fetchFlashSaleChannels() {
  return apiFetch<{ channels: FlashSaleChannelRow[] }>("/api/flash-sale");
}

export function fetchFlashSaleChannel(channelId: string) {
  return apiFetch<FlashSaleChannelDetail>(flashSaleBase(channelId));
}

export function fetchFlashSaleCandidates(channelId: string, opts: { search?: string; page?: number } = {}) {
  const q = new URLSearchParams();
  if (opts.search) q.set("search", opts.search);
  if (opts.page) q.set("page", String(opts.page));
  return apiFetch<{ items: FlashSaleCandidate[]; page: number; hasMore: boolean }>(`${flashSaleBase(channelId)}/candidates${q.size ? `?${q}` : ""}`);
}

/** Tính thử giá / tồn / lãi cho form đang gõ (không lưu gì). */
export function previewFlashSale(channelId: string, products: FlashSaleProductDraft[]) {
  return apiFetch<FlashSalePreview>(`${flashSaleBase(channelId)}/preview`, { method: "POST", body: JSON.stringify({ products }) });
}

export function fetchFlashSaleCampaign(channelId: string, campaignId: string) {
  return apiFetch<FlashSaleCampaignDetail>(`${flashSaleBase(channelId)}/campaigns/${campaignId}`);
}

/** Lưu trọn một chiến dịch: `campaignId` null = tạo mới. */
export function saveFlashSaleCampaign(channelId: string, campaignId: string | null, body: FlashSaleCampaignBody) {
  return apiFetch<{ id: string }>(`${flashSaleBase(channelId)}/campaigns${campaignId ? `/${campaignId}` : ""}`, {
    method: campaignId ? "PUT" : "POST",
    body: JSON.stringify(body),
  });
}

export function setFlashSaleCampaignEnabled(channelId: string, campaignId: string, enabled: boolean) {
  return apiFetch<{ enabled: boolean }>(`${flashSaleBase(channelId)}/campaigns/${campaignId}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
}

export function copyFlashSaleCampaign(channelId: string, campaignId: string, slots: { startMin: number; endMin: number }[]) {
  return apiFetch<{ created: number; skipped: number }>(`${flashSaleBase(channelId)}/campaigns/${campaignId}/copy`, { method: "POST", body: JSON.stringify({ slots }) });
}

export function deleteFlashSaleCampaign(channelId: string, campaignId: string) {
  return apiFetch<{ deleted: true }>(`${flashSaleBase(channelId)}/campaigns/${campaignId}`, { method: "DELETE" });
}

export function fetchFlashSaleSession(channelId: string, sessionId: string) {
  return apiFetch<FlashSaleSessionDetail>(`${flashSaleBase(channelId)}/sessions/${sessionId}`);
}
