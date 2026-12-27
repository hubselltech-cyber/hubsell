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

/**
 * NGÂN SÁCH của một sản phẩm con (lát S2). Sản phẩm con KHÔNG dùng bể kết nối chính và không được chạy quá các trần này;
 * vượt thì chính nó chờ hoặc nhận "bận", Hubsell không chờ thay. Mọi con số là MẶC ĐỊNH TỰ CHỌN (bản thiết kế mục 12),
 * chốt lại bằng bài thử tải (scripts/product-load-test.ts) và chế độ chạy bóng.
 */
export interface ProductBudget {
  /** Biến môi trường đặt cỡ làn kết nối riêng (1–10). Không đặt = sản phẩm dùng chung bể chính như trước. */
  dbPoolEnv: string;
  /** Làn riêng hết chỗ thì báo lỗi sau bấy nhiêu giây (bể chính chờ 30 giây — quá lâu cho một sản phẩm đang quá tải). */
  dbPoolTimeoutSec: number;
  /**
   * Biến môi trường đặt giới hạn thời gian MỘT CÂU LỆNH trên làn của sản phẩm, mili giây (lát S4). Không đặt = không
   * giới hạn (như bể chính). Đề nghị 5000: đường của Packing toàn câu theo chỉ mục, câu chạy quá 5 giây là câu hỏng.
   * ⚠️ Giới hạn đi qua tham số `options` của chuỗi kết nối; CHƯA kiểm nó có qua được bộ gộp của Supabase không —
   * phải thử trên production trước khi dựa vào.
   */
  statementTimeoutEnv: string;
  /**
   * VAN TỔNG của sản phẩm (lát S5) — công tắc đổi được lúc đang chạy (lib/runtime-switches.ts), kiểm TRƯỚC bước xác thực
   * nên lượt bị chặn không chạm database:
   *   (trống)   mở.
   *   readonly  không nhận VIỆC MỚI (các đường trong `newWork`), việc đang dở và việc xem vẫn chạy.
   *   busy      mọi request của sản phẩm nhận 503 kèm Retry-After.
   */
  valveEnv: string;
  /** Đường "nhận việc mới" của sản phẩm, tính từ sau tiền tố: [phương thức, đường dẫn]. */
  newWork: readonly (readonly [string, string])[];
  /** Công tắc trần số tài khoản tạo mới mỗi ngày (mở bán theo nấc): trống = không trần · 0 = đóng đăng ký. */
  signupCapEnv: string;
  /**
   * Công tắc khai ĐỊA CHỈ API CÔNG KHAI riêng của sản phẩm (lát S8), ví dụ https://packing-api.hubsell.vn. Có giá trị thì
   * /api/auth/* báo cho máy khách (features.apiBase) và máy khách gọi các đường của sản phẩm qua địa chỉ đó. Trống = máy
   * khách gọi chung địa chỉ với Hubsell. Nhờ vậy ngày tách sản phẩm ra máy riêng chỉ đổi công tắc này, không phát hành
   * lại app. Chỉ nhận https và tên miền hubsell.vn (xem productPublicApiBase).
   */
  publicApiEnv: string;
  /** Biến môi trường của cổng sản phẩm: trống = tắt · shadow = chỉ đếm · on = xếp hàng thật. */
  gateModeEnv: string;
  gate: {
    /** Số request của MỘT chủ shop chạy cùng lúc. */
    perOwner: number;
    /** Số request của CẢ sản phẩm chạy cùng lúc trong một tiến trình web. */
    global: number;
    /** Chờ tối đa bấy lâu rồi trả 503. Ngắn: máy quay giữ video ở máy và tự gửi lại. */
    waitMs: number;
    /** Hàng chờ tối đa của một chủ shop. */
    maxQueue: number;
  };
  /** Hạn tốc theo CHỦ SHOP (cộng mọi nhân viên, mọi máy quay): lượt / giây đều đặn và số lượt được dồn. */
  ownerRate: { perSec: number; burst: number };
}

export interface ProductDef {
  key: ProductKey;
  /** Tên hiện cho người (thẻ HQ). */
  name: string;
  /** Tiền tố đường dẫn của sản phẩm. Hubsell để trống: mọi đường dẫn không thuộc nhóm nào khác là của Hubsell. */
  prefixes: readonly string[];
  /** Chỉ sản phẩm con mới có. Hubsell là sản phẩm chính: dùng bể chính và cổng theo shop (config/request-lanes.ts). */
  budget?: ProductBudget;
}

/** Sản phẩm đang chạy trên máy chủ này. Hubsell (sản phẩm chính) đứng trước. */
export const PRODUCTS: readonly ProductDef[] = [
  { key: "hubsell", name: "Hubsell", prefixes: [] },
  // /api/orders/packing là màn quét đóng gói CỦA HUBSELL (cần nối gian), không phải sản phẩm Packing.
  {
    key: "packing",
    name: "Hubsell Packing",
    prefixes: ["/api/pack-videos"],
    budget: {
      dbPoolEnv: "PACKING_DB_POOL",
      dbPoolTimeoutSec: 3,
      statementTimeoutEnv: "PACKING_STATEMENT_TIMEOUT_MS",
      valveEnv: "PACKING_VALVE",
      // Mở một video mới (bản tải lên 1 và 2). Báo "tải xong", xem, tải về, xin vé phiên vẫn chạy khi van ở "readonly".
      newWork: [
        ["POST", "/"],
        ["POST", "/v2"],
      ],
      signupCapEnv: "PACKING_SIGNUP_PER_DAY",
      publicApiEnv: "PACKING_PUBLIC_API_URL",
      gateModeEnv: "PACKING_GATE_MODE",
      // Đo 27/12/2026 (bản thiết kế mục 16): một request của màn quay tốn 3–4 lượt database; làn 2 kết nối chạy được
      // khoảng 100 request / giây. 8 lượt cùng lúc = hàng chờ ở bể luôn ngắn (dưới ~100 ms).
      gate: { perOwner: 4, global: 8, waitMs: 2_000, maxQueue: 20 },
      // Bốn lần hạn tốc theo người dùng (5 / 50, config/pack-video.ts): một shop có thể có vài bàn đóng cùng quay.
      ownerRate: { perSec: 20, burst: 200 },
    },
  },
];

/**
 * Địa chỉ API công khai hợp lệ của một sản phẩm, hoặc null. Chỉ nhận https + tên miền hubsell.vn (hoặc tên miền con),
 * không kèm đường dẫn / tham số: giá trị này được gửi cho máy khách và máy khách sẽ gửi mã đăng nhập tới đó, nên một giá
 * trị gõ nhầm không được phép đưa mã đăng nhập ra ngoài. Máy khách kiểm lại đúng luật này.
 */
export function cleanPublicApiBase(raw: string | undefined | null): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
  if (u.pathname !== "/" && u.pathname !== "") return null;
  const host = u.hostname.toLowerCase();
  if (host !== "hubsell.vn" && !host.endsWith(".hubsell.vn")) return null;
  return `https://${u.host}`;
}

/** Ngân sách của một sản phẩm con; ném nếu sản phẩm không khai (lỗi lập trình, phải lộ ngay lúc khởi động). */
export function productBudget(key: ProductKey): ProductBudget {
  const b = PRODUCTS.find((p) => p.key === key)?.budget;
  if (!b) throw new Error(`Sản phẩm "${key}" chưa khai ngân sách trong config/products.ts`);
  return b;
}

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
