// ============================================================
// LỚP CỦA REQUEST — request nào phải đi qua cổng công bằng theo shop (27/12/2026, lát 2 của
// docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// Chỉ hai lớp bị cổng đếm:
//   · "heavy" — báo cáo / danh sách đọc nhiều database. Mỗi shop chỉ được chạy cùng lúc một số lượt.
//   · "hq"    — trang HQ của Hubsell (/api/admin). Chung MỘT hàng cho mọi tài khoản HQ.
// Mọi request khác (đăng nhập, gói, thông báo, quét đóng gói, lưu đơn lẻ…) KHÔNG qua cổng.
//
// Căn cứ chọn danh sách: các đường dẫn chậm nhiều lượt nhất trong log web 20–26/12/2026
// (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.16). Đường dẫn MỚI mà đọc nhiều database thì thêm vào đây.
//
// Cố ý KHÔNG đưa vào cổng những request mà phần lớn thời gian là CHỜ SÀN chứ không giữ kết nối database
// (làm mới Dòng tiền, đồng bộ sản phẩm, tra mã đơn, in phiếu hàng loạt): chúng chạy 10–60 giây, tính vào
// số lượt của shop thì chính shop đó bị nghẹt các báo cáo khác mà database không nhẹ đi. Đưa chúng ra
// chạy nền là việc của lát 4.
// ============================================================

export type RequestClass = "heavy" | "hq";

interface LaneRule {
  /** Khớp đúng đường dẫn này và mọi đường dẫn con (ranh giới là dấu "/"). */
  prefix?: string;
  /** Khớp đúng một đường dẫn, không tính đường dẫn con. */
  exact?: string;
  /** Chỉ áp cho phương thức này; bỏ trống = mọi phương thức. */
  method?: string;
}

/** Đường dẫn con nằm dưới một tiền tố nặng nhưng KHÔNG qua cổng (chờ sàn là chính). */
export const HEAVY_EXCEPT: readonly string[] = ["/api/finance/cash-flow/refresh", "/api/finance/sync-products"];

export const HEAVY_RULES: readonly LaneRule[] = [
  { prefix: "/api/finance" },
  { prefix: "/api/analytics" },
  { prefix: "/api/dashboard" },
  { prefix: "/api/quang-cao" },
  { prefix: "/api/ads" }, // tên cũ của /api/quang-cao
  { prefix: "/api/warehouse/returns" },
  { prefix: "/api/expenses" },
  { prefix: "/api/tax" },
  { prefix: "/api/mappings" },
  // Danh sách đơn. Các đường con của /api/orders (quét đóng gói, hành trình, đánh dấu đã in…) KHÔNG qua cổng.
  { exact: "/api/orders", method: "GET" },
];

export const HQ_RULES: readonly LaneRule[] = [{ prefix: "/api/admin" }];

/**
 * Đường dẫn của HQ KHÔNG qua cổng: thẻ "Công tắc vận hành". Đây là nút bật / LÙI của chính cổng này — để nó xếp hàng
 * sau các trang HQ 7–21 giây (trần HQ là 1) thì lúc cần lùi nhất lại không bấm được (rà 28/12/2026). Đọc / ghi một
 * bảng vài dòng, không phải việc nặng.
 */
export const HQ_EXCEPT: readonly string[] = ["/api/admin/switches"];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

function matches(rule: LaneRule, method: string, path: string): boolean {
  if (rule.method && rule.method !== method) return false;
  if (rule.exact) return path === rule.exact;
  return rule.prefix ? under(path, rule.prefix) : false;
}

/**
 * Lớp của một request, null = không qua cổng.
 * `path` là đường dẫn đầy đủ không kèm tham số (req.originalUrl cắt ở dấu "?"); dấu "/" cuối được bỏ.
 */
export function classifyRequest(method: string, path: string): RequestClass | null {
  const m = method.toUpperCase();
  const p = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  if (HQ_EXCEPT.some((e) => under(p, e))) return null;
  if (HQ_RULES.some((r) => matches(r, m, p))) return "hq";
  if (HEAVY_EXCEPT.some((e) => under(p, e))) return null;
  return HEAVY_RULES.some((r) => matches(r, m, p)) ? "heavy" : null;
}
