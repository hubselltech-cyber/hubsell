// ============================================================
// DANH MỤC SẢN PHẨM + NHÓM LƯU LƯỢNG (27/12/2026, lát S1 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// Hubsell không còn là sản phẩm duy nhất chạy trên máy chủ này: Hubsell Packing dùng chung tiến trình, chung
// database. Luật 2 của bản thiết kế: mỗi sản phẩm KHAI ở đây trước khi có đường dẫn. Lát S1 mới dùng tệp này
// để GẮN NHÃN request cho bảng điểm; các lát sau thêm ngân sách của từng sản phẩm vào đúng mục của nó
// (cỡ làn kết nối, trần request cùng lúc, hạn tốc, khe việc nền, công tắc) — đừng khai ở chỗ khác.
//
// Nhóm lưu lượng = sản phẩm + ba nhóm không thuộc sản phẩm nào:
//   · "webhook" — tin từ sàn / cổng thanh toán gọi vào. Ưu tiên cao nhất, có làn kết nối riêng.
//   · "core"    — lõi dùng chung mọi sản phẩm: đăng nhập, gói, thông báo, nhân viên, hỗ trợ, trang công khai.
//   · "hq"      — trang điều hành của Hubsell (/api/admin).
// Nhãn suy từ ĐƯỜNG DẪN, không từ tài khoản: request của tài khoản Packing vào /api/auth/me vẫn tính là "core".
// Tách phần lõi theo sản phẩm của tài khoản là việc của lát S3 (lối hẹp sang lõi), chưa làm ở đây.
//
// Tệp này thuần (không chạm database, không nhập gì của máy chủ) để bộ đếm và middleware gọi được.
// ============================================================

export type ProductKey = "hubsell" | "packing";
export type TrafficGroup = ProductKey | "core" | "webhook" | "hq";

export interface ProductDef {
  key: ProductKey;
  /** Tên hiện cho người (thẻ HQ). */
  name: string;
  /** Tiền tố đường dẫn của sản phẩm. Hubsell để trống: mọi đường dẫn không thuộc nhóm nào khác là của Hubsell. */
  prefixes: readonly string[];
}

/** Sản phẩm đang chạy trên máy chủ này. Hubsell (sản phẩm chính) đứng trước. */
export const PRODUCTS: readonly ProductDef[] = [
  { key: "hubsell", name: "Hubsell", prefixes: [] },
  // /api/orders/packing là màn quét đóng gói CỦA HUBSELL (cần nối gian), không phải sản phẩm Packing.
  { key: "packing", name: "Hubsell Packing", prefixes: ["/api/pack-videos"] },
];

/** Thứ tự hiện trên thẻ HQ: sản phẩm chính, sản phẩm con, rồi ba nhóm chung. */
export const TRAFFIC_GROUPS: readonly TrafficGroup[] = ["hubsell", "packing", "core", "webhook", "hq"];

export const TRAFFIC_GROUP_NAMES: Record<TrafficGroup, string> = {
  hubsell: "Hubsell",
  packing: "Hubsell Packing",
  core: "Lõi chung",
  webhook: "Tin từ sàn",
  hq: "HQ",
};

const WEBHOOK_PREFIXES = ["/api/webhooks", "/api/webhook", "/v1/webhooks"] as const;
const HQ_PREFIXES = ["/api/admin"] as const;
/** Lõi: thứ mọi sản phẩm đều cần. Thêm đường dẫn lõi mới thì thêm ở đây. */
const CORE_PREFIXES = [
  "/api/auth",
  "/api/subscription",
  "/api/notifications",
  "/api/staff",
  "/api/support-requests",
  "/api/referral",
  "/api/public",
  "/health",
] as const;
/** Nằm dưới một tiền tố lõi nhưng là việc của Hubsell (nối tài khoản quảng cáo). */
const HUBSELL_UNDER_CORE = ["/api/auth/hubsell-ads", "/api/auth/tiktok-ads"] as const;

/** Bảng tiền tố → nhóm. Khớp tiền tố DÀI NHẤT, ranh giới là dấu "/". */
export const TRAFFIC_RULES: readonly { prefix: string; group: TrafficGroup }[] = [
  ...PRODUCTS.flatMap((p) => p.prefixes.map((prefix) => ({ prefix, group: p.key as TrafficGroup }))),
  ...WEBHOOK_PREFIXES.map((prefix) => ({ prefix, group: "webhook" as const })),
  ...HQ_PREFIXES.map((prefix) => ({ prefix, group: "hq" as const })),
  ...CORE_PREFIXES.map((prefix) => ({ prefix, group: "core" as const })),
  ...HUBSELL_UNDER_CORE.map((prefix) => ({ prefix, group: "hubsell" as const })),
].sort((a, b) => b.prefix.length - a.prefix.length);

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/**
 * Nhóm lưu lượng của một request. `path` là đường dẫn đầy đủ, có hay không có tham số đều được; dấu "/" cuối bị bỏ.
 * Không khớp tiền tố nào = Hubsell.
 */
export function trafficGroupOf(path: string): TrafficGroup {
  const q = path.indexOf("?");
  let p = q < 0 ? path : path.slice(0, q);
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  for (const rule of TRAFFIC_RULES) if (under(p, rule.prefix)) return rule.group;
  return "hubsell";
}

/** Sản phẩm của một request, null nếu đường dẫn thuộc nhóm chung (lõi, webhook, HQ). */
export function productOfPath(path: string): ProductKey | null {
  const g = trafficGroupOf(path);
  return g === "hubsell" || g === "packing" ? g : null;
}
